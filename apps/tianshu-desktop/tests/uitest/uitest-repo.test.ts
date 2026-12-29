/**
 * uitest.repo 单测（v2 三表仓储，spec §3）：用例 CRUD/归属校验/级联删除、
 * createRun→recordStepResult→finishRun 时序字段、运行查询（lastRunOfCase
 * R10 heal 判定）、markOrphanRunsError（R12 启动清扫）、截图落盘。
 * prisma 经 vi.mock（commons/prisma-client）stub——session-repo 先例；
 * electron 经 vi.mock（commons/paths→data-root-config 的 app 依赖）——
 * file-write 先例；截图落盘根经 rootDir 参数注入 mkdtemp（skill-installer
 * skillsRoot 注入先例）。相对路径恒正斜杠形状（落库/预览 IPC 消费口径）。
 * DR 批1 Task 2（DR59/DR60）：finishRun 终态落库后经原生 SQL 写用例三个
 * 「最近」字段（不再 update 用例行——不刷新 updatedAt；只在新运行 id 更大
 * 时写）、createRun 落 datasetIndex/attempt、启动清扫标 error+unknown 后
 * 重算受影响用例（recomputeLastRun）。
 * DR 批1 Task 4（DR10–DR12/DR59/DR70）：目录一组方法（list/get/create/
 * rename/delete——归属、同层重名、深度上限）与本地字段两个方法（folderId /
 * priority 一条裸 SQL 批量写，不刷新 updatedAt）。
 * DR 批1 Task 5（DR26/DR66/DR67）：createCase 多收 folderId / priority 两个
 * 可选键（有值才落键）；duplicateCase 复制出私有行——源用例按 userId 查，
 * 指定的目标目录须为本人、且与源用例同一工作空间。
 * DR 批1 Task 6（DR61/DR62/DR64/DR65）：版本记录——createCase / updateCase /
 * upsertCentralCache 内容变了才落版本行（version 自增、快照取落库后的行、
 * 来源 human / ai / heal / team），非内容字段与没变的写入不产生版本，超过
 * 30 版裁最旧的（CASE_VERSION_KEEP，2026-12-28 用户裁定从 100 降——测试桩
 * version=31 断言删 lte:1，钉住的是常量当前值），写入失败只记 warn，
 * deleteCase 同事务删版本行。
 * DR 批1 Task 7（DR28/DR72）：caseRunStats 取代工程版批 6 的 flakeSummaries
 * ——固定两次原生查询（从 testCase 左连接的近 10 次终态窗口 + 正在运行的
 * 用例），钉 SQL 形状与绑定参数、零 run 用例的零值行、整数结果归一 number。
 * DR 批2 Task 1（DR35/DR36/DR66）：listAllRuns——跨用例的运行查询，恒三条
 * 原生查询（行 / 总数 / 分状态计数），钉 JOIN 与归属两键、筛选片段与参数
 * 顺序、计数不受状态格影响（R-1）、搜索词转义（R-3）、整数结果归一 number。
 * DR 批2 Task 2（DR37）：pruneRuns——清理旧记录，钉候选 SQL 的 JOIN、归属
 * 两键、排除运行中与截止时刻（Review Focus 3 的单测一半）、预览零写入、
 * 事务里先删步骤结果再删运行行、事务后重算最近结果、候选与孤儿目录都删、
 * 判孤儿与删行按 500 分批、单个目录删不掉只记 warn。文件系统操作经假的
 * RunArtifacts（真实现对真目录的测试在 run-artifacts.test）。
 * DR 批2 终审修复（F-M2 / F-M3 / F-M4 / F-M7）：两处 DELETE 的 where 带归属
 * 谓词（候选里混进别人的运行也删不到——重算与删目录同样只针对真正删掉
 * 的）、判孤儿的 findMany 恰按批查且不带归属、事务超时 30 秒、目录读取失败
 * 包成「运行目录读取失败: …」而库的错误原样上抛。
 * DR 批3 Task 5（DR61/DR63/DR64）：版本历史读取与回滚——listCaseVersions
 * 先验用例归属（别人的回 null、不查版本表）、按 version 升序；getCaseVersion
 * 的归属在 where 三键里；rollbackCase 把某一版的六个内容字段经 updateCase
 * 写回（spyOn 替身钉转调实参：来源 rollback、expectedUpdatedAt 透传），版本
 * 行不在抛「版本不存在或已被清理」。
 * DR 批4 Task 2（DR48–DR51）：overviewRunsSince / caseHealthRows——概览通道
 * （uitest:overview）的前两条取数，钉「恒一条原生查询：JOIN、归属两键、排除
 * 运行中、起点绑 Date、只取五列、整数归一 number」与「一次 findMany 取六列、
 * 按 id 升序、不逐用例取数」。
 * DR 批4 Task 4（DR54）：listCredentials 的返回行多一个 usedBy（引用它的用例
 * id 与名称，按用例 id 升序——orderBy 进查询，桩照 orderBy 排序来证明次序来自
 * 查询）；没被引用的凭据是空数组、引用查询仍只有一次（不逐条
 * 凭据查）。DR 批4 Task 10：refCount 退役（旧凭据面板是它唯一的读者）。
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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
    // DR 批1 Task 4：钉「本地字段只走裸 SQL、不经 Prisma update 族」的
    // 负向断言面（deleteFolder / setCasesFolder / setCasesPriority）
    updateMany: vi.fn(),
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
  credentialRecord: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    deleteMany: vi.fn(),
  },
  // $transaction 回调形态（automation.repo deleteTasks 同款）：tx 即 stub 本体
  $transaction: vi.fn(),
  // 裸 SQL 通道（touchCredentialUsed 绕开 @updatedAt，评审 Important）
  $executeRawUnsafe: vi.fn(),
  $queryRawUnsafe: vi.fn(),
  // 目录表（testFolder，DR 批1 v20——Task 4 目录一组方法）
  testFolder: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    deleteMany: vi.fn(),
  },
  // 版本历史表（testCaseVersion，DR 批1 v20）：Task 6 起版本记录在仓储层
  // （createCase / updateCase / upsertCentralCache 落行、deleteCase 连带删）；
  // DR 批3 Task 5 起版本历史读取与回滚也读它（findMany / findFirst）
  testCaseVersion: {
    create: vi.fn(),
    deleteMany: vi.fn(),
    findMany: vi.fn(),
    findFirst: vi.fn(),
  },
}));

vi.mock("electron", () => ({
  // commons/paths→data-root-config 仅用 getPath/isPackaged（file-write 先例）
  app: { getPath: vi.fn(() => "/tmp"), isPackaged: false },
}));
vi.mock("../../electron/commons/prisma-client", () => ({
  default: prismaStub,
}));
// Log 模块加载即 ensureTianshuData（automation-runner.test 先例）——整体
// 替换；deleteCase 清基线容错（评审 Important）的 warn 分支有断言
const logMock = vi.hoisted(() => ({
  warn: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
}));
vi.mock("../../electron/commons/Log", () => ({ default: logMock }));
// security 域密封/解封替身（四期四线 T3：getCredentialPlaintext 解封面——
// 真实现引 electron safeStorage，repo 测试面保持离线）
const secretFieldMock = vi.hoisted(() => ({
  sealSecret: vi.fn(async (_field: string, value: string | null) => value),
  openSecret: vi.fn(async (_field: string, stored: string | null) => stored),
}));
vi.mock("../../electron/domains/security/secret-field", () => secretFieldMock);

import UitestRepo, {
  type TestCaseRow,
  type TestCaseVersionRow,
  type TestFolderRow,
  type TestRunRow,
} from "../../electron/domains/ai/uitest/uitest.repo";
import type { RunArtifacts } from "../../electron/domains/ai/uitest/run-artifacts";
import { persistUitestOutcomes } from "../../electron/domains/ai/uitest/uitest-tools";
import type { StepOutcome, UitestDriver } from "@tianshu/core";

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
    configJson: null,
    enabled: true,
    storageStateRelPath: null,
    credentialId: null,
    centralId: null,
    createdBySessionId: null,
    createdAt: new Date("2026-11-01T00:00:00Z"),
    updatedAt: new Date("2026-11-02T00:00:00Z"),
    lastRunAt: null,
    folderId: null,
    priority: null,
    lastRunId: null,
    lastRunStatus: null,
    version: 1,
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
    failureCategory: null,
    datasetIndex: null,
    attempt: null,
    ...overrides,
  };
}

/** 凭据 vault 行（credentialRecord，三期 §4.1；四期四线 +teamCredentialId） */
function makeCredentialRow(
  overrides: Partial<{
    id: number;
    userId: number;
    name: string;
    kind: string;
    sealedBlob: string;
    createdAt: Date;
    updatedAt: Date;
    lastUsedAt: Date | null;
    teamCredentialId: string | null;
  }> = {},
) {
  return {
    id: 5,
    userId: UID,
    name: "后台登录态",
    kind: "storageState",
    sealedBlob: "enc:v1:AAAA",
    createdAt: new Date("2026-11-20T00:00:00Z"),
    updatedAt: new Date("2026-11-21T00:00:00Z"),
    lastUsedAt: null,
    teamCredentialId: null,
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
        configJson: null,
      },
    });
    expect(created).toBe(row);
  });

  it("createCase：configJson 透传落库（用例级配置 EN1 工程版批 1——vars/datasets/netMocks/viewport/locale/timezone/stopOnFailure/retryCount/harReplay/stepScreenshots（DR 批3 DR73）十键序列化文本）", async () => {
    const row = makeCaseRow({ configJson: '{"vars":{"u":"alice"}}' });
    prismaStub.testCase.create.mockResolvedValue(row);
    const created = await UitestRepo.createCase({
      userId: UID,
      workspaceId: 7,
      name: "带配置用例",
      stepsJson: "[]",
      configJson: '{"vars":{"u":"alice"}}',
    });
    expect(prismaStub.testCase.create).toHaveBeenCalledWith({
      data: {
        userId: UID,
        workspaceId: 7,
        name: "带配置用例",
        description: null,
        baseUrl: null,
        stepsJson: "[]",
        tagsJson: null,
        configJson: '{"vars":{"u":"alice"}}',
      },
    });
    expect(created).toBe(row);
  });

  it("updateCase：归属校验后 patch 原样转发（仅给出的键；含 storageStateRelPath null 透传——save_case 铸凭据清残留依赖此径）", async () => {
    const updated = makeCaseRow({ name: "改名", version: 2 });
    prismaStub.testCase.findFirst.mockResolvedValue({
      id: 1,
      name: "登录冒烟",
      stepsJson: "[]",
      centralId: null,
      baseUrl: null,
      description: null,
      tagsJson: null,
      configJson: null,
    });
    prismaStub.testCase.update.mockResolvedValue(updated);
    const row = await UitestRepo.updateCase(1, UID, {
      name: "改名",
      enabled: false,
      // 终审 I1：清残留键透传（patch 类型只放行 null——写侧不可能借
      // updateCase 写入非空 relPath）
      storageStateRelPath: null,
    });
    expect(prismaStub.testCase.findFirst).toHaveBeenCalledWith({
      where: { id: 1, userId: UID },
      // stepsJson 一并取出（R29 清基线单点需旧值比对；本 patch 无
      // stepsJson 不触发清理）；centralId 一并取出（四期 R69 只读判定）；
      // 六个内容字段一并取出（DR 批1 Task 6：内容变没变的旧值比对）
      select: {
        id: true,
        stepsJson: true,
        centralId: true,
        name: true,
        baseUrl: true,
        description: true,
        tagsJson: true,
        configJson: true,
      },
    });
    expect(prismaStub.testCase.update).toHaveBeenCalledWith({
      where: { id: 1 },
      // 名称变了 → 带 version 自增（DR 批1 Task 6）；启停与 relPath 不是
      // 内容字段，不参与「变没变」的判定
      data: {
        name: "改名",
        enabled: false,
        storageStateRelPath: null,
        version: { increment: 1 },
      },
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

  it("deleteCase：基线目录随用例一并清除（台账 T3 minor③，孤儿磁盘残留）；非本人不动基线", async () => {
    await withTmpDataRoot(async (root) => {
      const dir = seedBaselineDir(root, 1);
      const otherDir = seedBaselineDir(root, 99);
      prismaStub.testCase.findFirst.mockResolvedValue({ id: 1 });
      prismaStub.testRun.findMany.mockResolvedValue([]);
      await expect(UitestRepo.deleteCase(1, UID)).resolves.toBe(1);
      expect(existsSync(dir)).toBe(false);
      // 非本人/不存在（find null → 0）不动其基线目录
      prismaStub.testCase.findFirst.mockResolvedValue(null);
      await expect(UitestRepo.deleteCase(99, UID)).resolves.toBe(0);
      expect(existsSync(otherDir)).toBe(true);
    });
  });

  it("deleteCase：清基线失败（Windows 文件锁 EBUSY/EPERM）→ 不改删除结果仍返回 1 + Log.warn（评审 Important：事务已提交用例已删，抛错只会造成删除失败假象且重试早退成永久孤儿）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 1 });
    prismaStub.testRun.findMany.mockResolvedValue([]);
    const spy = vi
      .spyOn(UitestRepo, "clearBaselines")
      .mockRejectedValueOnce(new Error("EBUSY: resource busy or locked"));
    try {
      await expect(UitestRepo.deleteCase(1, UID)).resolves.toBe(1);
    } finally {
      spy.mockRestore();
    }
    expect(logMock.warn).toHaveBeenCalledWith(
      expect.stringContaining("清基线/HAR 目录失败"),
    );
    expect(logMock.warn.mock.calls[0][0]).toContain("EBUSY");
    // 事务（级联删除）已在清基线之前完成——删除语义不受影响
    expect(prismaStub.testCase.deleteMany).toHaveBeenCalled();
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

  it("createRun：datasetIndex / attempt 给了才落键", async () => {
    prismaStub.testRun.create.mockResolvedValue({ id: 11 });
    await UitestRepo.createRun({
      caseId: 1,
      triggerType: "replay",
      stepsSnapshotJson: "[]",
      datasetIndex: 2,
      attempt: 1,
    });
    expect(prismaStub.testRun.create.mock.calls[0]![0].data).toMatchObject({
      datasetIndex: 2,
      attempt: 1,
    });
    await UitestRepo.createRun({
      caseId: 1,
      triggerType: "replay",
      stepsSnapshotJson: "[]",
    });
    expect(prismaStub.testRun.create.mock.calls[1]![0].data).not.toHaveProperty(
      "datasetIndex",
    );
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
        diffImageRelPath: null,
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
        diffImageRelPath: null,
      },
    });
  });

  it("finishRun：终态字段落库后用原生 SQL 写用例三个「最近」字段，不再 update 用例行；只在新运行更新时写（DR59）", async () => {
    prismaStub.testRun.update.mockResolvedValue(
      makeRunRow({ id: 11, caseId: 1 }),
    );
    await UitestRepo.finishRun(11, {
      status: "failed",
      passedSteps: 2,
      failedSteps: 1,
      totalSteps: 3,
      durationMs: 4500,
      error: "步骤 3 断言失败",
      failureCategory: "assertion",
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
        failureCategory: "assertion",
        finishedAt: expect.any(Date),
      },
      select: { caseId: true },
    });
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
    expect(prismaStub.$executeRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining(
        "UPDATE testCase SET lastRunAt = ?, lastRunId = ?, lastRunStatus = ?",
      ),
      expect.any(Date),
      11,
      "failed",
      11,
      11,
    );
    const sql = prismaStub.$executeRawUnsafe.mock.calls[0]![0] as string;
    expect(sql).toContain("AND (lastRunId IS NULL OR lastRunId < ?)");
    expect(sql).not.toContain("updatedAt");
    // lastRunAt 与 finishedAt 是同一时刻（同一个 Date 实参——不是另取的
    // now，否则会晚 finishedAt 一个库往返的毫秒数）
    const updateData = prismaStub.testRun.update.mock.calls[0]![0].data as {
      finishedAt: Date;
    };
    expect(prismaStub.$executeRawUnsafe.mock.calls[0]![1]).toBe(
      updateData.finishedAt,
    );
  });

  it("finishRun：通过的运行不带 failureCategory 键", async () => {
    prismaStub.testRun.update.mockResolvedValue(
      makeRunRow({ id: 11, caseId: 1 }),
    );
    await UitestRepo.finishRun(11, {
      status: "passed",
      passedSteps: 3,
      failedSteps: 0,
      totalSteps: 3,
      durationMs: 3000,
    });
    const data = prismaStub.testRun.update.mock.calls[0]![0].data as Record<
      string,
      unknown
    >;
    expect("failureCategory" in data).toBe(false);
    // 全绿收口：error 缺省归一 null
    expect(data.error).toBeNull();
    expect(prismaStub.$executeRawUnsafe).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.any(Date),
      11,
      "passed",
      11,
      11,
    );
  });
});

describe("运行查询", () => {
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

  it("markOrphanRunsError：标 error 并归 unknown，随后重算受影响用例的三个「最近」字段", async () => {
    prismaStub.testRun.findMany.mockResolvedValue([
      { caseId: 1 },
      { caseId: 5 },
      { caseId: 1 },
    ]);
    prismaStub.testRun.updateMany.mockResolvedValue({ count: 3 });
    expect(await UitestRepo.markOrphanRunsError()).toBe(3);
    // 先查遗留运行（R12）——受影响用例取自查询结果
    expect(prismaStub.testRun.findMany).toHaveBeenCalledWith({
      where: { status: "running" },
      select: { caseId: true },
    });
    expect(prismaStub.testRun.updateMany).toHaveBeenCalledWith({
      where: { status: "running" },
      data: { status: "error", error: "应用中断", failureCategory: "unknown" },
    });
    // caseId 去重后重算（1、5 各一次）
    expect(prismaStub.$executeRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining(
        "lastRunAt = (SELECT COALESCE(r.finishedAt, r.startedAt) FROM testRun r",
      ),
      1,
      5,
    );
  });

  it("markOrphanRunsError：没有遗留运行时不重算", async () => {
    prismaStub.testRun.findMany.mockResolvedValue([]);
    expect(await UitestRepo.markOrphanRunsError()).toBe(0);
    expect(prismaStub.testRun.updateMany).not.toHaveBeenCalled();
    expect(prismaStub.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it("recomputeLastRun：空数组直接返回", async () => {
    await UitestRepo.recomputeLastRun([]);
    expect(prismaStub.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it("recomputeLastRun：一条语句，占位符按 id 个数生成（id 走绑定参数不拼进 SQL）；只看已收口的运行", async () => {
    await UitestRepo.recomputeLastRun([1, 5]);
    expect(prismaStub.$executeRawUnsafe).toHaveBeenCalledTimes(1);
    const [sql, ...ids] = prismaStub.$executeRawUnsafe.mock.calls[0]!;
    expect(sql).toContain("WHERE id IN (?, ?)");
    expect(ids).toEqual([1, 5]);
    // 三个子查询都排除 running：在跑的那条 id 更大，让它占位后收口会被
    // writeLastRun 的严格 < 守卫挡住、用例卡在 running；'running' 是 SQL
    // 固定字面量，绑定参数仍只有 id
    expect(sql.split("AND r.status != 'running'").length - 1).toBe(3);
  });

  it("caseRunStats：恒两次原生查询——每用例近 10 次终态新到旧 + 正在运行的用例，两条语句的归属子句都是 userId AND workspaceId（DR 批1 Task 7，DR28/DR72）", async () => {
    prismaStub.$queryRawUnsafe
      .mockResolvedValueOnce([
        { caseId: 1, status: "passed", durationMs: 120 },
        { caseId: 1, status: "failed", durationMs: 900 },
        { caseId: 2, status: "error", durationMs: null },
      ])
      .mockResolvedValueOnce([{ caseId: 3 }]);
    expect(await UitestRepo.caseRunStats(UID, 7)).toEqual({
      stats: [
        {
          caseId: 1,
          statuses: ["passed", "failed"],
          lastDurationMs: 120,
          flaky: true,
        },
        // error 运行占窗位、不进分子分母（全 error 不算抖动）；durationMs
        // 为 null 的最近一次运行原样出 null
        { caseId: 2, statuses: ["error"], lastDurationMs: null, flaky: false },
      ],
      runningCaseIds: [3],
    });
    expect(prismaStub.$queryRawUnsafe).toHaveBeenCalledTimes(2);
    // 从 testCase 出发左连接终态运行：零 run 用例也占一行（规格 DR28
    // 「每个用例」近 10 次），不再是有运行才有行；窗按运行 id 倒序编号
    const windowSql = prismaStub.$queryRawUnsafe.mock.calls[0]![0] as string;
    expect(windowSql).toContain(
      "LEFT JOIN testRun r ON r.caseId = c.id AND r.status <> 'running'",
    );
    expect(windowSql).toContain(
      "ROW_NUMBER() OVER (PARTITION BY c.id ORDER BY r.id DESC)",
    );
    // 窗口大小钉数值本身：`toContain("WHERE rn <= 10")` 对 `rn <= 100` 同样放行
    expect(/WHERE rn <= (\d+) ORDER/.exec(windowSql)?.[1]).toBe("10");
    // 归属按 userId + workspaceId 过滤，值全走绑定参数。子句钉文本：两个
    // 条件必须是 AND——OR 会让同空间的他人、他空间的本人漏进结果
    expect(windowSql).toContain("WHERE c.userId = ? AND c.workspaceId = ?");
    expect(prismaStub.$queryRawUnsafe.mock.calls[0]!.slice(1)).toEqual([
      UID,
      7,
    ]);
    const runningSql = prismaStub.$queryRawUnsafe.mock.calls[1]![0] as string;
    // 只看运行中的：与归属条件之间也是 AND（OR 会让跑完的运行占进来）
    expect(runningSql).toContain("AND r.status = 'running'");
    // 同一用例多条运行中的运行只报一次
    expect(runningSql).toContain("SELECT DISTINCT r.caseId");
    // 归属子句与窗口语句同一形态，值同样走绑定参数
    expect(runningSql).toContain("WHERE c.userId = ? AND c.workspaceId = ?");
    expect(prismaStub.$queryRawUnsafe.mock.calls[1]!.slice(1)).toEqual([
      UID,
      7,
    ]);
  });

  it("caseRunStats：零 run 用例（左连接未命中的 status=null 行）归零值行", async () => {
    prismaStub.$queryRawUnsafe
      .mockResolvedValueOnce([
        { caseId: 4, status: null, durationMs: null },
        { caseId: 5, status: "failed", durationMs: 7 },
      ])
      .mockResolvedValueOnce([]);
    expect(await UitestRepo.caseRunStats(UID, 7)).toEqual({
      stats: [
        { caseId: 4, statuses: [], lastDurationMs: null, flaky: false },
        // 全 failed = 稳定失败，不算抖动
        { caseId: 5, statuses: ["failed"], lastDurationMs: 7, flaky: false },
      ],
      runningCaseIds: [],
    });
  });

  it("caseRunStats：返回 300 个用例的行，也还是两次查询（DR72——查询次数不随用例数增长）", async () => {
    prismaStub.$queryRawUnsafe
      .mockResolvedValueOnce(
        Array.from({ length: 300 }, (_, i) => ({
          caseId: i + 1,
          status: "passed",
          durationMs: 1,
        })),
      )
      .mockResolvedValueOnce([]);
    const result = await UitestRepo.caseRunStats(UID, 7);
    expect(result.stats).toHaveLength(300);
    expect(prismaStub.$queryRawUnsafe).toHaveBeenCalledTimes(2);
    // 逐用例取数的模型查询（被取代的 flakeSummaries 形态）不再发生
    expect(prismaStub.testRun.findMany).not.toHaveBeenCalled();
  });

  it("caseRunStats：整数结果一律归一 number——桩回 bigint 时 caseId / lastDurationMs / runningCaseIds 的元素仍是 number", async () => {
    // 真 Prisma 的 $queryRawUnsafe 对没有声明类型的整数结果回 bigint
    // （COUNT(*)、PRAGMA 列之类）——出参契约是 number，渲染层与 E2E 的
    // 严格相等都按 number 比对，所以不挑查询形状、一律归一
    prismaStub.$queryRawUnsafe
      .mockResolvedValueOnce([
        { caseId: 1n, status: "passed", durationMs: 120n },
        { caseId: 2n, status: "failed", durationMs: null },
      ])
      .mockResolvedValueOnce([{ caseId: 3n }]);
    const out = await UitestRepo.caseRunStats(UID, 7);
    expect(out.stats[0]!.caseId).toBe(1);
    expect(typeof out.stats[0]!.caseId).toBe("number");
    expect(out.stats[0]!.lastDurationMs).toBe(120);
    expect(typeof out.stats[0]!.lastDurationMs).toBe("number");
    expect(out.stats[1]!.caseId).toBe(2);
    expect(typeof out.stats[1]!.caseId).toBe("number");
    expect(out.stats[1]!.lastDurationMs).toBeNull();
    expect(out.runningCaseIds).toEqual([3]);
    expect(typeof out.runningCaseIds[0]).toBe("number");
  });

  // —— 概览的两条取数（DR 批4 Task 2，DR48–DR51；通道 uitest:overview 的前两条语句）

  it("overviewRunsSince：恒一条原生查询——带 JOIN、归属两键、排除运行中、startedAt 下界绑 Date；caseId 归一 number", async () => {
    const since = new Date("2026-12-09T00:00:00.000Z");
    // 真 Prisma 的 $queryRawUnsafe 对没有声明类型的整数结果回 bigint
    // （caseRunStats 的归一用例同款），出参契约是 number
    prismaStub.$queryRawUnsafe.mockResolvedValueOnce([
      {
        caseId: BigInt(1),
        status: "passed",
        triggerType: "replay",
        startedAt: since,
        failureCategory: null,
      },
    ]);
    const rows = await UitestRepo.overviewRunsSince(UID, 7, since);
    expect(prismaStub.$queryRawUnsafe).toHaveBeenCalledTimes(1);
    const [sql, ...params] = prismaStub.$queryRawUnsafe.mock.calls[0]!;
    // 归属经用例行按 userId + workspaceId 过滤（RUN_LIST_FROM 同款）
    expect(sql).toContain("JOIN testCase c ON c.id = r.caseId");
    expect(sql).toContain("WHERE c.userId = ? AND c.workspaceId = ?");
    // 进行中的运行不取（B4-3）；当前周期与上一周期一次取全，起点走绑定参数
    expect(sql).toContain("AND r.status <> 'running'");
    expect(sql).toContain("AND r.startedAt >= ?");
    // 只取分桶要的五列——整份步骤快照、会话与耗时都不取
    expect(sql).not.toContain("stepsSnapshotJson");
    expect(sql).not.toContain("sessionId");
    expect(sql).not.toContain("durationMs");
    // 绑定参数：归属两键在前，起点是调用方给的同一个 Date 实例（绑字符串
    // 会在同一天的边界上比错）
    expect(params).toEqual([UID, 7, since]);
    expect(params[2]).toBe(since);
    expect(rows).toEqual([
      {
        caseId: 1,
        status: "passed",
        triggerType: "replay",
        startedAt: since,
        failureCategory: null,
      },
    ]);
    expect(typeof rows[0]!.caseId).toBe("number");
  });

  it("caseHealthRows：一次 findMany——按 userId + workspaceId 取六列、按 id 升序", async () => {
    const row = makeCaseRow({ lastRunId: null, lastRunAt: null });
    prismaStub.testCase.findMany.mockResolvedValueOnce([row]);
    const rows = await UitestRepo.caseHealthRows(UID, 7);
    expect(prismaStub.testCase.findMany).toHaveBeenCalledTimes(1);
    expect(prismaStub.testCase.findMany).toHaveBeenCalledWith({
      where: { userId: UID, workspaceId: 7 },
      select: {
        id: true,
        name: true,
        enabled: true,
        priority: true,
        lastRunId: true,
        lastRunAt: true,
      },
      orderBy: { id: "asc" },
    });
    expect(rows).toEqual([row]);
    expect(rows[0]).toBe(row);
  });

  it("caseHealthRows：逐用例取数的模型查询不发生", async () => {
    prismaStub.testCase.findMany.mockResolvedValueOnce([
      makeCaseRow({ lastRunId: null, lastRunAt: null }),
    ]);
    await UitestRepo.caseHealthRows(UID, 7);
    expect(prismaStub.testCase.findFirst).not.toHaveBeenCalled();
    expect(prismaStub.testRun.findMany).not.toHaveBeenCalled();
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

  it("saveStepScreenshot occurrence：同 index 第二次出现加 -<k> 后缀，k=0 文件名与现状逐字节一致（EN3 平铺防同名覆盖，终审 Minor 3）", async () => {
    const root = makeTmpRoot();
    const first = Buffer.from("round-1");
    const second = Buffer.from("round-2");
    // k=0：缺省不传（既有调用方零改动面）——后缀省略，文件名与旧格式一致
    const rel0 = await UitestRepo.saveStepScreenshot(12, 3, first, root);
    // k=1：同 index 第二次出现（loop 两轮截图/失败步+子步同 index 形态）
    const rel1 = await UitestRepo.saveStepScreenshot(12, 3, second, root, 1);
    expect(rel0).toBe("uitest/runs/12/step-3.png");
    expect(rel1).toBe("uitest/runs/12/step-3-1.png");
    // 两文件并存互不覆盖，内容各自完整（同名覆盖即证据丢失）
    expect(
      readFileSync(path.join(root, "uitest", "runs", "12", "step-3.png")),
    ).toEqual(first);
    expect(
      readFileSync(path.join(root, "uitest", "runs", "12", "step-3-1.png")),
    ).toEqual(second);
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

/**
 * 清基线测试的临时数据根：clearBaselines/updateCase 清目录走
 * commons/paths 数据根解析（无 rootDir 注入参数，签名照 brief 逐字），
 * 测试经 TIANSHU_DATA_ROOT 环境变量按调用时取值特性重定向，用后恢复。
 */
async function withTmpDataRoot(
  fn: (root: string) => Promise<void>,
): Promise<void> {
  const root = makeTmpRoot();
  const prev = process.env.TIANSHU_DATA_ROOT;
  process.env.TIANSHU_DATA_ROOT = root;
  try {
    await fn(root);
  } finally {
    if (prev === undefined) {
      delete process.env.TIANSHU_DATA_ROOT;
    } else {
      process.env.TIANSHU_DATA_ROOT = prev;
    }
  }
}

/** 造基线目录（dev 分组——electron mock isPackaged:false）含一个基线文件 */
function seedBaselineDir(root: string, caseId: number): string {
  const dir = path.join(root, "dev", "uitest", "baselines", String(caseId));
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "step-2.png"), "baseline-png");
  return dir;
}

describe("清基线单点（三期 R25/R29）", () => {
  it("clearBaselines：删 uitest/baselines/<caseId>/ 整目录；目录不存在静默", async () => {
    await withTmpDataRoot(async (root) => {
      const dir = seedBaselineDir(root, 5);
      await UitestRepo.clearBaselines(5);
      expect(existsSync(dir)).toBe(false);
      // 不存在的用例基线目录不炸、也不新造目录（rmSync force 语义）
      await expect(UitestRepo.clearBaselines(404)).resolves.toBeUndefined();
      expect(
        existsSync(path.join(root, "dev", "uitest", "baselines", "404")),
      ).toBe(false);
    });
  });

  it("updateCase：stepsJson 值变更先清基线目录再落库（save_case/caseUpdate 两写径共用单点）", async () => {
    await withTmpDataRoot(async (root) => {
      const dir = seedBaselineDir(root, 1);
      const row = makeCaseRow({ stepsJson: "[]" });
      prismaStub.testCase.findFirst.mockResolvedValue(row);
      prismaStub.testCase.update.mockResolvedValue(row);
      const updated = await UitestRepo.updateCase(1, UID, {
        stepsJson: '[{"kind":"goto","url":"/v2"}]',
      });
      expect(existsSync(dir)).toBe(false);
      // 步骤变了 → 带 version 自增（DR 批1 Task 6）
      expect(prismaStub.testCase.update).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          stepsJson: '[{"kind":"goto","url":"/v2"}]',
          version: { increment: 1 },
        },
      });
      expect(updated).toBe(row);
    });
  });

  it("updateCase：stepsJson 值未变更不清基线（先读旧值比对）", async () => {
    await withTmpDataRoot(async (root) => {
      const dir = seedBaselineDir(root, 1);
      prismaStub.testCase.findFirst.mockResolvedValue(
        makeCaseRow({ stepsJson: "[]" }),
      );
      prismaStub.testCase.update.mockResolvedValue(makeCaseRow());
      await UitestRepo.updateCase(1, UID, { stepsJson: "[]" });
      expect(existsSync(dir)).toBe(true);
      expect(prismaStub.testCase.update).toHaveBeenCalled();
    });
  });

  it("updateCase：patch 无 stepsJson 不清基线（改名等编辑不触发重捕获）", async () => {
    await withTmpDataRoot(async (root) => {
      const dir = seedBaselineDir(root, 1);
      prismaStub.testCase.findFirst.mockResolvedValue(makeCaseRow());
      prismaStub.testCase.update.mockResolvedValue(makeCaseRow());
      await UitestRepo.updateCase(1, UID, { name: "改名" });
      expect(existsSync(dir)).toBe(true);
    });
  });

  it("updateCase：configJson 透传且变更不清基线（EN1——基线绑定步骤结构，vars 类配置变更不清）；null=清配置回全缺省", async () => {
    await withTmpDataRoot(async (root) => {
      const dir = seedBaselineDir(root, 1);
      prismaStub.testCase.findFirst.mockResolvedValue(
        makeCaseRow({ stepsJson: "[]" }),
      );
      prismaStub.testCase.update.mockResolvedValue(makeCaseRow());
      await UitestRepo.updateCase(1, UID, {
        configJson: '{"stopOnFailure":false}',
      });
      // 配置从 null 变成有值 → 内容变了，带 version 自增（DR 批1 Task 6）
      expect(prismaStub.testCase.update).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          configJson: '{"stopOnFailure":false}',
          version: { increment: 1 },
        },
      });
      // stepsJson 未动 → 基线目录保留
      expect(existsSync(dir)).toBe(true);
      // null 透传=清配置（回全缺省）——credentialId 解绑同款键语义。桩回的
      // 旧值仍是 configJson=null，与 patch 同值 → 内容没变、不带 version 自增
      await UitestRepo.updateCase(1, UID, { configJson: null });
      expect(prismaStub.testCase.update).toHaveBeenLastCalledWith({
        where: { id: 1 },
        data: { configJson: null },
      });
      expect(existsSync(dir)).toBe(true);
    });
  });

  it("updateCase：他人/不存在用例 → throw 且不碰基线目录", async () => {
    await withTmpDataRoot(async (root) => {
      const dir = seedBaselineDir(root, 99);
      prismaStub.testCase.findFirst.mockResolvedValue(null);
      await expect(
        UitestRepo.updateCase(99, UID, { stepsJson: "[]" }),
      ).rejects.toThrow("uitest case 99 not found");
      expect(existsSync(dir)).toBe(true);
      expect(prismaStub.testCase.update).not.toHaveBeenCalled();
    });
  });
});

/** 编辑器第一批 repo 面（spec R8/R9）：updateCase 乐观锁条件更新
 *  （expectedUpdatedAt——仅人工编辑写径携带，AI save_case 不传）与
 *  credentialId 值校验（R9 防悬空引用；null=解绑不校验）。mock 层不走
 *  where 过滤：乐观锁「未命中」以 Once 队列返 null 表达（P-2 裁定
 *  口径），复查存在性第二次 findFirst 表达「行仍存在」。 */
describe("updateCase 扩展（编辑器第一批 R8/R9）", () => {
  const SAVED_AT = "2026-12-06T00:00:00.000Z";

  it("expectedUpdatedAt 提供：归属查询附 updatedAt 等值条件（条件更新），命中后正常落库", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ updatedAt: new Date(SAVED_AT) }),
    );
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow());
    await UitestRepo.updateCase(
      1,
      UID,
      { name: "改名" },
      { expectedUpdatedAt: SAVED_AT },
    );
    expect(prismaStub.testCase.findFirst).toHaveBeenCalledWith({
      where: { id: 1, userId: UID, updatedAt: new Date(SAVED_AT) },
      select: {
        id: true,
        stepsJson: true,
        centralId: true,
        name: true,
        baseUrl: true,
        description: true,
        tagsJson: true,
        configJson: true,
      },
    });
    // 改名=内容变了 → 带 version 自增（DR 批1 Task 6）
    expect(prismaStub.testCase.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { name: "改名", version: { increment: 1 } },
    });
  });

  it("乐观锁未命中行仍存在 → UITEST_CASE_STALE；未带锁写径 where 恰两键（AI save_case 零 diff）", async () => {
    prismaStub.testCase.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 1 });
    await expect(
      UitestRepo.updateCase(
        1,
        UID,
        { name: "x" },
        { expectedUpdatedAt: SAVED_AT },
      ),
    ).rejects.toThrow("UITEST_CASE_STALE");
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();

    // 未带锁（AI save_case / 既有写径）：where 无 updatedAt 键，行为零 diff
    prismaStub.testCase.findFirst.mockReset();
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ stepsJson: "[]" }),
    );
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow());
    await UitestRepo.updateCase(1, UID, { name: "y" });
    expect(prismaStub.testCase.findFirst).toHaveBeenLastCalledWith({
      where: { id: 1, userId: UID },
      select: {
        id: true,
        stepsJson: true,
        centralId: true,
        name: true,
        baseUrl: true,
        description: true,
        tagsJson: true,
        configJson: true,
      },
    });
  });

  it("乐观锁未命中行亦不存在 → not found（同口径不泄露存在性）", async () => {
    prismaStub.testCase.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    await expect(
      UitestRepo.updateCase(
        2,
        UID,
        { name: "x" },
        { expectedUpdatedAt: SAVED_AT },
      ),
    ).rejects.toThrow("uitest case 2 not found");
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  });

  it("credentialId 指向非本人/不存在凭据 → 拒绝且不落库、不清基线（值校验先于清基线）", async () => {
    await withTmpDataRoot(async (root) => {
      const dir = seedBaselineDir(root, 1);
      prismaStub.testCase.findFirst.mockResolvedValue(
        makeCaseRow({ stepsJson: "[]" }),
      );
      prismaStub.credentialRecord.findFirst.mockResolvedValue(null);
      await expect(
        UitestRepo.updateCase(1, UID, {
          stepsJson: '[{"kind":"goto","url":"/v2"}]',
          credentialId: 42,
        }),
      ).rejects.toThrow("凭据不存在或无权访问");
      expect(prismaStub.testCase.update).not.toHaveBeenCalled();
      // 值校验先于清基线：patch 携带变更的 stepsJson 仍不清目录
      expect(existsSync(dir)).toBe(true);
    });
  });

  it("credentialId null=解绑：跳过值校验直接透传（不查凭据）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ credentialId: 9 }),
    );
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow());
    await UitestRepo.updateCase(1, UID, { credentialId: null });
    expect(prismaStub.credentialRecord.findFirst).not.toHaveBeenCalled();
    expect(prismaStub.testCase.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { credentialId: null },
    });
  });

  it("credentialId 校验在 centralId 只读拦截之后：已发布行带 credentialId → 先拒只读", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ centralId: "ct-9" }),
    );
    await expect(
      UitestRepo.updateCase(1, UID, { credentialId: 9 }),
    ).rejects.toThrow("已发布用例请在团队区编辑");
    expect(prismaStub.credentialRecord.findFirst).not.toHaveBeenCalled();
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  });
});

describe("凭据 vault CRUD（三期 §4.1，均带 userId 隔离）", () => {
  it("createCredential：sealedBlob 落库只回 id", async () => {
    prismaStub.credentialRecord.create.mockResolvedValue({ id: 5 });
    await expect(
      UitestRepo.createCredential(UID, "后台登录态", "enc:v1:AAAA"),
    ).resolves.toEqual({ id: 5 });
    expect(prismaStub.credentialRecord.create).toHaveBeenCalledWith({
      data: { userId: UID, name: "后台登录态", sealedBlob: "enc:v1:AAAA" },
      select: { id: true },
    });
  });

  it("updateCredentialBlob：归属校验后就地刷新 sealedBlob（R41 id 不变）", async () => {
    prismaStub.credentialRecord.findFirst.mockResolvedValue({ id: 5 });
    await UitestRepo.updateCredentialBlob(UID, 5, "enc:v1:BBBB");
    expect(prismaStub.credentialRecord.findFirst).toHaveBeenCalledWith({
      where: { id: 5, userId: UID },
      select: { id: true },
    });
    expect(prismaStub.credentialRecord.update).toHaveBeenCalledWith({
      where: { id: 5 },
      data: { sealedBlob: "enc:v1:BBBB" },
    });
  });

  it("renameCredential：归属校验后改 name", async () => {
    prismaStub.credentialRecord.findFirst.mockResolvedValue({ id: 5 });
    await UitestRepo.renameCredential(UID, 5, "新名字");
    expect(prismaStub.credentialRecord.update).toHaveBeenCalledWith({
      where: { id: 5 },
      data: { name: "新名字" },
    });
  });

  it("updateCredentialBlob/renameCredential：他人/不存在 → throw（不泄露存在性），不落 update", async () => {
    prismaStub.credentialRecord.findFirst.mockResolvedValue(null);
    await expect(
      UitestRepo.updateCredentialBlob(UID, 99, "enc:v1:XX"),
    ).rejects.toThrow("uitest credential 99 not found");
    await expect(UitestRepo.renameCredential(UID, 99, "x")).rejects.toThrow(
      "uitest credential 99 not found",
    );
    expect(prismaStub.credentialRecord.update).not.toHaveBeenCalled();
  });

  it("deleteCredential：被引用拦截——返回引用用例名不删行（R35）", async () => {
    prismaStub.credentialRecord.findFirst.mockResolvedValue({ id: 5 });
    prismaStub.testCase.findMany.mockResolvedValue([
      { name: "登录冒烟" },
      { name: "下单链路" },
    ]);
    await expect(UitestRepo.deleteCredential(UID, 5)).resolves.toEqual({
      ok: false,
      caseNames: ["登录冒烟", "下单链路"],
    });
    expect(prismaStub.testCase.findMany).toHaveBeenCalledWith({
      where: { userId: UID, credentialId: 5 },
      select: { name: true },
    });
    expect(prismaStub.credentialRecord.deleteMany).not.toHaveBeenCalled();
  });

  it("deleteCredential：无引用删行返回 ok:true", async () => {
    prismaStub.credentialRecord.findFirst.mockResolvedValue({ id: 6 });
    prismaStub.testCase.findMany.mockResolvedValue([]);
    await expect(UitestRepo.deleteCredential(UID, 6)).resolves.toEqual({
      ok: true,
    });
    expect(prismaStub.credentialRecord.deleteMany).toHaveBeenCalledWith({
      where: { id: 6, userId: UID },
    });
  });

  it("deleteCredential：他人/不存在 → throw，不触引用查询与删行", async () => {
    prismaStub.credentialRecord.findFirst.mockResolvedValue(null);
    await expect(UitestRepo.deleteCredential(UID, 99)).rejects.toThrow(
      "uitest credential 99 not found",
    );
    expect(prismaStub.testCase.findMany).not.toHaveBeenCalled();
    expect(prismaStub.credentialRecord.deleteMany).not.toHaveBeenCalled();
  });

  it("listCredentials：encrypted 按信封前缀判定、byteSize 字节长；usedBy 带用例 id 与名称、按用例 id 升序（DR54）", async () => {
    const d0 = new Date("2026-11-21T00:00:00Z");
    const d1 = new Date("2026-11-22T08:00:00Z");
    prismaStub.credentialRecord.findMany.mockResolvedValue([
      makeCredentialRow({ id: 5, updatedAt: d0, lastUsedAt: d1 }),
      makeCredentialRow({
        id: 6,
        name: "明文凭据",
        sealedBlob: "plain-secret",
        updatedAt: d1,
        lastUsedAt: null,
        teamCredentialId: "tv-6",
      }),
    ]);
    // 引用查询的桩照 orderBy 排序（真库会照 orderBy 返回）；夹具故意把 103
    // 放在 101 前——仓储不带 orderBy 时 usedBy 就是桩的次序 [103, 101]
    prismaStub.testCase.findMany.mockImplementationOnce(
      async (args: { orderBy?: { id?: "asc" | "desc" } }) => {
        const rows = [
          { credentialId: 5, id: 103, name: "对账" },
          { credentialId: 6, id: 102, name: "下单流" },
          { credentialId: 5, id: 101, name: "登录冒烟" },
        ];
        const order = args.orderBy?.id;
        if (order !== "asc" && order !== "desc") return rows;
        return [...rows].sort((a, b) =>
          order === "asc" ? a.id - b.id : b.id - a.id,
        );
      },
    );
    const rows = await UitestRepo.listCredentials(UID);
    expect(prismaStub.credentialRecord.findMany).toHaveBeenCalledWith({
      where: { userId: UID },
      orderBy: { updatedAt: "desc" },
    });
    expect(prismaStub.testCase.findMany).toHaveBeenCalledWith({
      where: { userId: UID, credentialId: { not: null } },
      select: { credentialId: true, id: true, name: true },
      orderBy: { id: "asc" },
    });
    expect(rows).toEqual([
      {
        id: 5,
        name: "后台登录态",
        kind: "storageState",
        encrypted: true,
        byteSize: Buffer.byteLength("enc:v1:AAAA"),
        updatedAt: d0,
        lastUsedAt: d1,
        usedBy: [
          { caseId: 101, name: "登录冒烟" },
          { caseId: 103, name: "对账" },
        ],
        teamCredentialId: null,
      },
      {
        id: 6,
        name: "明文凭据",
        kind: "storageState",
        encrypted: false,
        byteSize: Buffer.byteLength("plain-secret"),
        updatedAt: d1,
        lastUsedAt: null,
        usedBy: [{ caseId: 102, name: "下单流" }],
        teamCredentialId: "tv-6",
      },
    ]);
  });

  it("listCredentials：没有被引用的凭据 usedBy 是空数组；引用查询仍只有一次（不逐条凭据查）", async () => {
    prismaStub.credentialRecord.findMany.mockResolvedValue([
      makeCredentialRow({ id: 5 }),
      makeCredentialRow({ id: 6, name: "备用登录态" }),
    ]);
    prismaStub.testCase.findMany.mockResolvedValue([
      { credentialId: 5, id: 1, name: "甲" },
    ]);
    const rows = await UitestRepo.listCredentials(UID);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ id: 6, usedBy: [] });
    expect(prismaStub.testCase.findMany).toHaveBeenCalledTimes(1);
  });

  it("touchCredentialUsed：裸 UPDATE 只写 lastUsedAt（userId 归属），不连带翻新 updatedAt", async () => {
    prismaStub.$executeRawUnsafe.mockResolvedValue(1);
    await UitestRepo.touchCredentialUsed(UID, 5);
    expect(prismaStub.$executeRawUnsafe).toHaveBeenCalledWith(
      "UPDATE credentialRecord SET lastUsedAt = ? WHERE id = ? AND userId = ?",
      expect.any(Date),
      5,
      UID,
    );
    // SQL 只碰 lastUsedAt 列——updatedAt 挂 @updatedAt，Prisma update 族
    // 即便只写 lastUsedAt 也会连带翻新，R35 面板「更新时间」会被重放使用
    // 刷成使用序（评审 Important，2026-11-27）
    const sql = String(prismaStub.$executeRawUnsafe.mock.calls[0][0]);
    expect(sql).not.toContain("updatedAt");
    expect(prismaStub.credentialRecord.updateMany).not.toHaveBeenCalled();
    expect(prismaStub.credentialRecord.update).not.toHaveBeenCalled();
  });
});

describe("步行持久化 diffImageRelPath 透传（三期 R27，T6 视觉 ctx 回写）", () => {
  /** driver stub：失败步强制截图通道（persist 内消费） */
  function makeDriverStub(): UitestDriver {
    return {
      screenshot: vi.fn(async () => Buffer.from("evidence-fullpage")),
    } as unknown as UitestDriver;
  }

  it("persistUitestOutcomes：diffImageRelPathByStep 按步透传 recordStepResult，无映射步 null", async () => {
    prismaStub.testStepResult.create.mockResolvedValue({});
    const outcomes: StepOutcome[] = [
      {
        index: 0,
        kind: "act",
        action: "click",
        status: "passed",
        durationMs: 10,
      },
      {
        index: 1,
        kind: "expect",
        status: "failed",
        detail: "视觉基线不一致：diff 5% > 阈 2%",
        durationMs: 20,
        screenshot: Buffer.from("viewport-actual"),
      },
    ];
    await persistUitestOutcomes(
      UitestRepo,
      11,
      outcomes,
      makeDriverStub(),
      makeTmpRoot(),
      {
        diffImageRelPathByStep: new Map([
          [1, "uitest/runs/11/step-1-diff.png"],
        ]),
      },
    );
    expect(prismaStub.testStepResult.create).toHaveBeenCalledTimes(2);
    expect(prismaStub.testStepResult.create).toHaveBeenNthCalledWith(1, {
      data: {
        runId: 11,
        stepIndex: 0,
        stepKind: "act",
        action: "click",
        status: "passed",
        detail: null,
        durationMs: 10,
        screenshotPath: null,
        diffImageRelPath: null,
      },
    });
    expect(prismaStub.testStepResult.create).toHaveBeenNthCalledWith(2, {
      data: {
        runId: 11,
        stepIndex: 1,
        stepKind: "expect",
        action: null,
        status: "failed",
        detail: "视觉基线不一致：diff 5% > 阈 2%",
        durationMs: 20,
        screenshotPath: "uitest/runs/11/step-1.png",
        diffImageRelPath: "uitest/runs/11/step-1-diff.png",
      },
    });
  });

  it("recordStepResult：diffImageRelPath 缺省归一 null（列可空语义集中）", async () => {
    prismaStub.testStepResult.create.mockResolvedValue({});
    await UitestRepo.recordStepResult(11, {
      stepIndex: 3,
      stepKind: "expect",
      status: "passed",
      detail: "已捕获基线",
      durationMs: 40,
    });
    expect(prismaStub.testStepResult.create).toHaveBeenCalledWith({
      data: {
        runId: 11,
        stepIndex: 3,
        stepKind: "expect",
        action: null,
        status: "passed",
        detail: "已捕获基线",
        durationMs: 40,
        screenshotPath: null,
        diffImageRelPath: null,
      },
    });
  });
});

describe("中心用例库缓存行与只读强制（四期 R61/R67/R68/R69）", () => {
  it("updateCase：centralId 非空行 throw「已发布用例请在团队区编辑」且零副作用——update 未落、步骤未变、基线目录未清（R69 拦截先于任何写与清基线）", async () => {
    await withTmpDataRoot(async (root) => {
      const dir = seedBaselineDir(root, 1);
      prismaStub.testCase.findFirst.mockResolvedValue(
        makeCaseRow({ centralId: "ct-1", stepsJson: "[]" }),
      );
      await expect(
        UitestRepo.updateCase(1, UID, {
          stepsJson: '[{"kind":"goto","url":"/v2"}]',
        }),
      ).rejects.toThrow("已发布用例请在团队区编辑");
      expect(prismaStub.testCase.update).not.toHaveBeenCalled();
      expect(existsSync(dir)).toBe(true);
    });
  });

  it("deleteCase：centralId 非空行 throw 且零副作用——无级联删除、基线目录未清（R69）", async () => {
    await withTmpDataRoot(async (root) => {
      const dir = seedBaselineDir(root, 1);
      prismaStub.testCase.findFirst.mockResolvedValue(
        makeCaseRow({ centralId: "ct-1" }),
      );
      await expect(UitestRepo.deleteCase(1, UID)).rejects.toThrow(
        "已发布用例请在团队区编辑",
      );
      expect(prismaStub.testRun.findMany).not.toHaveBeenCalled();
      expect(prismaStub.testStepResult.deleteMany).not.toHaveBeenCalled();
      expect(prismaStub.testRun.deleteMany).not.toHaveBeenCalled();
      expect(prismaStub.testCase.deleteMany).not.toHaveBeenCalled();
      expect(existsSync(dir)).toBe(true);
    });
  });

  it("updateCase：centralId null 行为零 diff——归属校验取 centralId、stepsJson 变更清基线、update 落库全照旧", async () => {
    await withTmpDataRoot(async (root) => {
      const dir = seedBaselineDir(root, 1);
      prismaStub.testCase.findFirst.mockResolvedValue(
        makeCaseRow({ centralId: null, stepsJson: "[]" }),
      );
      prismaStub.testCase.update.mockResolvedValue(makeCaseRow());
      await UitestRepo.updateCase(1, UID, {
        stepsJson: '[{"kind":"goto","url":"/v2"}]',
      });
      expect(prismaStub.testCase.findFirst).toHaveBeenCalledWith({
        where: { id: 1, userId: UID },
        select: {
          id: true,
          stepsJson: true,
          centralId: true,
          name: true,
          baseUrl: true,
          description: true,
          tagsJson: true,
          configJson: true,
        },
      });
      expect(existsSync(dir)).toBe(false);
      // 步骤变了 → 带 version 自增（DR 批1 Task 6）
      expect(prismaStub.testCase.update).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          stepsJson: '[{"kind":"goto","url":"/v2"}]',
          version: { increment: 1 },
        },
      });
    });
  });

  it("deleteCase：centralId null 行为零 diff——级联删除照旧返回 1", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 1, centralId: null });
    prismaStub.testRun.findMany.mockResolvedValue([]);
    await expect(UitestRepo.deleteCase(1, UID)).resolves.toBe(1);
    expect(prismaStub.testCase.deleteMany).toHaveBeenCalledWith({
      where: { id: 1, userId: UID },
    });
  });

  it("upsertCentralCache：无 centralId 行 → 新建（enabled=true/credentialId=null/storageStateRelPath=null 挂 centralId），created=true", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    prismaStub.testCase.create.mockResolvedValue({ id: 42 });
    await expect(
      UitestRepo.upsertCentralCache(UID, 7, {
        centralId: "ct-9",
        name: "下单链路",
        baseUrl: "https://shop.example.com",
        stepsJson: '[{"kind":"goto","url":"/"}]',
      }),
    ).resolves.toEqual({ caseId: 42, created: true });
    expect(prismaStub.testCase.findFirst).toHaveBeenCalledWith({
      where: { userId: UID, workspaceId: 7, centralId: "ct-9" },
    });
    expect(prismaStub.testCase.create).toHaveBeenCalledWith({
      data: {
        userId: UID,
        workspaceId: 7,
        name: "下单链路",
        baseUrl: "https://shop.example.com",
        description: null,
        stepsJson: '[{"kind":"goto","url":"/"}]',
        tagsJson: null,
        configJson: null,
        enabled: true,
        credentialId: null,
        storageStateRelPath: null,
        centralId: "ct-9",
      },
      select: { id: true },
    });
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  });

  it("upsertCentralCache：已有 centralId 行 → 仅刷新六字段（id 稳定、enabled/credentialId/storageStateRelPath/centralId 不入 data）+ stepsJson 变更先清基线目录（R29 同一单点，评审 I1），created=false", async () => {
    await withTmpDataRoot(async (root) => {
      const dir = seedBaselineDir(root, 42);
      prismaStub.testCase.findFirst.mockResolvedValue(
        makeCaseRow({
          id: 42,
          centralId: "ct-9",
          enabled: false,
          credentialId: 5,
          stepsJson: "[]",
        }),
      );
      // 桩回的是刷新后的行（真库语义：六字段已是中心的新内容、version 已加一）
      const refreshed = makeCaseRow({
        id: 42,
        version: 2,
        name: "下单链路 v2",
        baseUrl: "https://shop.example.com/v2",
        description: "中心同步",
        stepsJson: '[{"kind":"goto","url":"/v2"}]',
        tagsJson: '["冒烟"]',
      });
      prismaStub.testCase.update.mockResolvedValue(refreshed);
      await expect(
        UitestRepo.upsertCentralCache(UID, 7, {
          centralId: "ct-9",
          name: "下单链路 v2",
          baseUrl: "https://shop.example.com/v2",
          description: "中心同步",
          stepsJson: '[{"kind":"goto","url":"/v2"}]',
          tagsJson: '["冒烟"]',
        }),
      ).resolves.toEqual({ caseId: 42, created: false });
      expect(prismaStub.testCase.update).toHaveBeenCalledWith({
        where: { id: 42 },
        // 内容变了 → 六字段之外带 version 自增（DR 批1 Task 6，DR62）
        data: {
          name: "下单链路 v2",
          baseUrl: "https://shop.example.com/v2",
          description: "中心同步",
          stepsJson: '[{"kind":"goto","url":"/v2"}]',
          tagsJson: '["冒烟"]',
          configJson: null,
          version: { increment: 1 },
        },
      });
      // 刷新的一版来源记 team，快照取自更新后的行
      expect(prismaStub.testCaseVersion.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          caseId: 42,
          version: 2,
          source: "team",
          name: refreshed.name,
          stepsJson: refreshed.stepsJson,
        }),
      });
      expect(prismaStub.testCase.create).not.toHaveBeenCalled();
      expect(existsSync(dir)).toBe(false);
    });
  });

  it("upsertCentralCache：刷新 stepsJson 未变 → 基线目录保留、六字段照刷（评审 I1 反向）", async () => {
    await withTmpDataRoot(async (root) => {
      const dir = seedBaselineDir(root, 42);
      prismaStub.testCase.findFirst.mockResolvedValue(
        makeCaseRow({ id: 42, centralId: "ct-9", stepsJson: "[]" }),
      );
      prismaStub.testCase.update.mockResolvedValue(makeCaseRow({ id: 42 }));
      await UitestRepo.upsertCentralCache(UID, 7, {
        centralId: "ct-9",
        name: "改名不动步骤",
        baseUrl: "https://shop.example.com",
        stepsJson: "[]",
      });
      expect(existsSync(dir)).toBe(true);
      expect(prismaStub.testCase.update).toHaveBeenCalledWith({
        where: { id: 42 },
        data: expect.objectContaining({ name: "改名不动步骤" }),
      });
    });
  });

  it("upsertCentralCache：configJson 入六字段（新建透传/刷新覆写、未携带归一 null——description/tagsJson 同款）且变更不清基线（EN1——基线绑定步骤结构，vars 类配置变更不清）", async () => {
    await withTmpDataRoot(async (root) => {
      // 新建分支：configJson 透传落新行
      prismaStub.testCase.findFirst.mockResolvedValueOnce(null);
      prismaStub.testCase.create.mockResolvedValue({ id: 43 });
      await UitestRepo.upsertCentralCache(UID, 7, {
        centralId: "ct-cfg",
        name: "带配置中心用例",
        baseUrl: "https://shop.example.com",
        stepsJson: "[]",
        configJson: '{"vars":{"u":"alice"}}',
      });
      expect(prismaStub.testCase.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          centralId: "ct-cfg",
          configJson: '{"vars":{"u":"alice"}}',
        }),
        select: { id: true },
      });
      // 刷新分支：stepsJson 不变、仅 configJson 变 → 覆写但基线保留
      const dir = seedBaselineDir(root, 42);
      prismaStub.testCase.findFirst.mockResolvedValue(
        makeCaseRow({
          id: 42,
          centralId: "ct-9",
          stepsJson: "[]",
          configJson: '{"retryCount":1}',
        }),
      );
      prismaStub.testCase.update.mockResolvedValue(makeCaseRow({ id: 42 }));
      await UitestRepo.upsertCentralCache(UID, 7, {
        centralId: "ct-9",
        name: "改配置不动步骤",
        baseUrl: "https://shop.example.com",
        stepsJson: "[]",
        configJson: '{"stopOnFailure":false}',
      });
      expect(prismaStub.testCase.update).toHaveBeenCalledWith({
        where: { id: 42 },
        data: expect.objectContaining({
          configJson: '{"stopOnFailure":false}',
        }),
      });
      expect(existsSync(dir)).toBe(true);
      // 未携带 configJson 的载荷 → 归一 null 覆写（中心权威字段集语义）
      await UitestRepo.upsertCentralCache(UID, 7, {
        centralId: "ct-9",
        name: "旧载荷",
        baseUrl: "https://shop.example.com",
        stepsJson: "[]",
      });
      expect(prismaStub.testCase.update).toHaveBeenLastCalledWith({
        where: { id: 42 },
        data: expect.objectContaining({ configJson: null }),
      });
      expect(existsSync(dir)).toBe(true);
    });
  });

  it("upsertCentralCache：查径 userId+workspaceId+centralId 三键——同 userId 不同 workspace 各自 upsert 互不串行（评审 I2）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    prismaStub.testCase.create.mockResolvedValue({ id: 42 });
    await UitestRepo.upsertCentralCache(UID, 7, {
      centralId: "ct-9",
      name: "ws7 副本",
      baseUrl: "https://shop.example.com",
      stepsJson: "[]",
    });
    await UitestRepo.upsertCentralCache(UID, 8, {
      centralId: "ct-9",
      name: "ws8 副本",
      baseUrl: "https://shop.example.com",
      stepsJson: "[]",
    });
    expect(prismaStub.testCase.findFirst).toHaveBeenNthCalledWith(1, {
      where: { userId: UID, workspaceId: 7, centralId: "ct-9" },
    });
    expect(prismaStub.testCase.findFirst).toHaveBeenNthCalledWith(2, {
      where: { userId: UID, workspaceId: 8, centralId: "ct-9" },
    });
    // 各 workspace 各建各行（ws8 查不到 ws7 行 → 新建而非静默刷新）
    expect(prismaStub.testCase.create).toHaveBeenCalledTimes(2);
    expect(prismaStub.testCase.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        data: expect.objectContaining({ workspaceId: 7, centralId: "ct-9" }),
      }),
    );
    expect(prismaStub.testCase.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        data: expect.objectContaining({ workspaceId: 8, centralId: "ct-9" }),
      }),
    );
  });

  it("upsertCentralCache 刷新分支：centralId 行不被 R69 拦（直写不经 updateCase）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ id: 42, centralId: "ct-9" }),
    );
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow({ id: 42 }));
    await expect(
      UitestRepo.upsertCentralCache(UID, 7, {
        centralId: "ct-9",
        name: "x",
        baseUrl: "https://a.example.com",
        stepsJson: "[]",
      }),
    ).resolves.toEqual({ caseId: 42, created: false });
    expect(prismaStub.testCase.update).toHaveBeenCalled();
  });

  it("upsertCentralCache：并发唯一冲突（P2002）→ 重查对手方行转就地刷新（恰一行不重复建行，created=false；P2-2 v18 唯一索引防线）", async () => {
    prismaStub.testCase.findFirst
      .mockResolvedValueOnce(null) // 首查未持有（并发双拉输家窗口）
      .mockResolvedValueOnce(
        makeCaseRow({ id: 42, centralId: "ct-race", stepsJson: "[]" }),
      ); // 冲突后重查命中赢家行
    prismaStub.testCase.create.mockRejectedValueOnce(
      Object.assign(new Error("Unique constraint failed"), { code: "P2002" }),
    );
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow({ id: 42 }));
    await expect(
      UitestRepo.upsertCentralCache(UID, 7, {
        centralId: "ct-race",
        name: "下单链路",
        baseUrl: "https://shop.example.com",
        stepsJson: "[]",
      }),
    ).resolves.toEqual({ caseId: 42, created: false });
    // 恰一次 create（不重复建行）——重查命中后转 update 就地刷新（内容与
    // 赢家行不同 → 带 version 自增，DR 批1 Task 6）
    expect(prismaStub.testCase.create).toHaveBeenCalledTimes(1);
    expect(prismaStub.testCase.update).toHaveBeenCalledWith({
      where: { id: 42 },
      data: {
        name: "下单链路",
        baseUrl: "https://shop.example.com",
        description: null,
        stepsJson: "[]",
        tagsJson: null,
        configJson: null,
        version: { increment: 1 },
      },
    });
  });

  it("upsertCentralCache：唯一冲突后重查仍无行（异常态）→ 原冲突错误上抛", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    prismaStub.testCase.create.mockRejectedValue(
      Object.assign(new Error("Unique constraint failed"), { code: "P2002" }),
    );
    await expect(
      UitestRepo.upsertCentralCache(UID, 7, {
        centralId: "ct-race2",
        name: "下单链路",
        baseUrl: "https://shop.example.com",
        stepsJson: "[]",
      }),
    ).rejects.toThrow("Unique constraint failed");
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  });

  it("detachCentral：centralId 置 null（行内容保留），置空后行恢复可编辑（updateCase 不再拦）", async () => {
    prismaStub.testCase.findFirst
      .mockResolvedValueOnce({ id: 1, centralId: "ct-1" }) // detachCentral 归属校验
      .mockResolvedValueOnce(
        makeCaseRow({ id: 1, stepsJson: "[]", centralId: null }),
      ); // updateCase 归属校验
    // 第一次 update 是 detach；第二次是改名后的行（名称已换、version 已加一）
    prismaStub.testCase.update
      .mockResolvedValueOnce(makeCaseRow({ centralId: null }))
      .mockResolvedValueOnce(
        makeCaseRow({ centralId: null, name: "改回私有名", version: 2 }),
      );
    await expect(UitestRepo.detachCentral(1, UID)).resolves.toBeUndefined();
    expect(prismaStub.testCase.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { centralId: null },
    });
    await UitestRepo.updateCase(1, UID, { name: "改回私有名" });
    // 改名=内容变了 → 带 version 自增（DR 批1 Task 6）
    expect(prismaStub.testCase.update).toHaveBeenLastCalledWith({
      where: { id: 1 },
      data: { name: "改回私有名", version: { increment: 1 } },
    });
  });

  it("detachCentral：他人/不存在 → throw（同 updateCase 口径），不落 update", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    await expect(UitestRepo.detachCentral(99, UID)).rejects.toThrow(
      "uitest case 99 not found",
    );
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  });

  it("attachCentral：未挂接行 → 回填照旧（空→非空单方向，终审 M1 行为不变面）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValueOnce({
      id: 1,
      centralId: null,
    });
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow({ id: 1 }));
    await expect(
      UitestRepo.attachCentral(1, UID, "ct-1"),
    ).resolves.toBeUndefined();
    expect(prismaStub.testCase.findFirst).toHaveBeenCalledWith({
      where: { id: 1, userId: UID },
      select: { id: true, centralId: true },
    });
    expect(prismaStub.testCase.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { centralId: "ct-1" },
    });
  });

  it("attachCentral：已挂接行（centralId 非空且 ≠ 新值）再 attach → throw 且行不变（终审 M1：覆写会孤儿化旧中心行，防线在主进程）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValueOnce({
      id: 1,
      centralId: "ct-1",
    });
    await expect(UitestRepo.attachCentral(1, UID, "ct-2")).rejects.toThrow(
      "已发布用例请勿重复发布",
    );
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  });

  it("attachCentral：同值再 attach → 幂等放行（仅拦 ≠ 新值的重复挂接）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValueOnce({
      id: 1,
      centralId: "ct-1",
    });
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow({ id: 1 }));
    await expect(
      UitestRepo.attachCentral(1, UID, "ct-1"),
    ).resolves.toBeUndefined();
    expect(prismaStub.testCase.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { centralId: "ct-1" },
    });
  });
});

describe("团队凭据对齐 repo（四期四线 T3，spec 2026-11-29 §3）", () => {
  it("upsertCredentialFromTeam：未持有 → 新建（teamCredentialId 落行、version 不落库——对照值即时比对）created=true", async () => {
    prismaStub.credentialRecord.findFirst.mockResolvedValue(null);
    prismaStub.credentialRecord.create.mockResolvedValue({ id: 9 });
    await expect(
      UitestRepo.upsertCredentialFromTeam(UID, {
        teamCredentialId: "tv-1",
        name: "团队登录态",
        sealedBlob: "enc:v1:SEALED",
        version: 2,
      }),
    ).resolves.toEqual({ credentialId: 9, created: true });
    expect(prismaStub.credentialRecord.findFirst).toHaveBeenCalledWith({
      where: { userId: UID, teamCredentialId: "tv-1" },
    });
    expect(prismaStub.credentialRecord.create).toHaveBeenCalledWith({
      data: {
        userId: UID,
        name: "团队登录态",
        sealedBlob: "enc:v1:SEALED",
        teamCredentialId: "tv-1",
      },
      select: { id: true },
    });
  });

  it("upsertCredentialFromTeam：已持有 → 就地刷新 sealedBlob/name（id 不变照 R41、version 不落库）created=false", async () => {
    prismaStub.credentialRecord.findFirst.mockResolvedValue(
      makeCredentialRow({ id: 5, teamCredentialId: "tv-1" }),
    );
    await expect(
      UitestRepo.upsertCredentialFromTeam(UID, {
        teamCredentialId: "tv-1",
        name: "团队登录态改名",
        sealedBlob: "enc:v1:NEW",
        version: 3,
      }),
    ).resolves.toEqual({ credentialId: 5, created: false });
    expect(prismaStub.credentialRecord.create).not.toHaveBeenCalled();
    expect(prismaStub.credentialRecord.update).toHaveBeenCalledWith({
      where: { id: 5 },
      data: { sealedBlob: "enc:v1:NEW", name: "团队登录态改名" },
    });
  });

  it("upsertCredentialFromTeam：并发唯一冲突（P2002）→ 重查对手方行转就地刷新（恰一行，created=false）", async () => {
    prismaStub.credentialRecord.findFirst
      .mockResolvedValueOnce(null) // 首查未持有
      .mockResolvedValueOnce({ id: 7, teamCredentialId: "tv-race" }); // 冲突后重查命中
    prismaStub.credentialRecord.create.mockRejectedValueOnce(
      Object.assign(new Error("Unique constraint failed"), { code: "P2002" }),
    );
    await expect(
      UitestRepo.upsertCredentialFromTeam(UID, {
        teamCredentialId: "tv-race",
        name: "团队登录态",
        sealedBlob: "enc:v1:S",
        version: 1,
      }),
    ).resolves.toEqual({ credentialId: 7, created: false });
    expect(prismaStub.credentialRecord.create).toHaveBeenCalledTimes(1);
    expect(prismaStub.credentialRecord.update).toHaveBeenCalledWith({
      where: { id: 7 },
      data: { sealedBlob: "enc:v1:S", name: "团队登录态" },
    });
  });

  it("upsertCredentialFromTeam：唯一冲突后重查仍无行（异常态）→ 原冲突错误上抛", async () => {
    prismaStub.credentialRecord.findFirst.mockResolvedValue(null);
    prismaStub.credentialRecord.create.mockRejectedValue(
      Object.assign(new Error("Unique constraint failed"), { code: "P2002" }),
    );
    await expect(
      UitestRepo.upsertCredentialFromTeam(UID, {
        teamCredentialId: "tv-race2",
        name: "团队登录态",
        sealedBlob: "enc:v1:S",
        version: 1,
      }),
    ).rejects.toThrow("Unique constraint failed");
    expect(prismaStub.credentialRecord.update).not.toHaveBeenCalled();
  });

  it("getCredentialPlaintext：行在场 → openSecret 解封回明文；非本人/不存在 → null 不泄露存在性；解封失败 → null", async () => {
    prismaStub.credentialRecord.findFirst.mockResolvedValueOnce({
      sealedBlob: "enc:v1:AAAA",
    });
    secretFieldMock.openSecret.mockResolvedValueOnce('{"cookies":[]}');
    await expect(UitestRepo.getCredentialPlaintext(5, UID)).resolves.toBe(
      '{"cookies":[]}',
    );
    expect(prismaStub.credentialRecord.findFirst).toHaveBeenCalledWith({
      where: { id: 5, userId: UID },
      select: { sealedBlob: true },
    });

    prismaStub.credentialRecord.findFirst.mockResolvedValueOnce(null);
    await expect(
      UitestRepo.getCredentialPlaintext(99, UID),
    ).resolves.toBeNull();

    prismaStub.credentialRecord.findFirst.mockResolvedValueOnce({
      sealedBlob: "enc:v1:AAAA",
    });
    secretFieldMock.openSecret.mockResolvedValueOnce(null);
    await expect(UitestRepo.getCredentialPlaintext(5, UID)).resolves.toBeNull();
  });

  it("getCredentialByTeamId：按 userId+teamCredentialId 查 {id}；无 → null", async () => {
    prismaStub.credentialRecord.findFirst.mockResolvedValueOnce({ id: 5 });
    await expect(
      UitestRepo.getCredentialByTeamId(UID, "tv-1"),
    ).resolves.toEqual({ id: 5 });
    expect(prismaStub.credentialRecord.findFirst).toHaveBeenCalledWith({
      where: { userId: UID, teamCredentialId: "tv-1" },
      select: { id: true },
    });
    prismaStub.credentialRecord.findFirst.mockResolvedValueOnce(null);
    await expect(
      UitestRepo.getCredentialByTeamId(UID, "tv-x"),
    ).resolves.toBeNull();
  });

  it("attachCaseCredential：归属校验后回填 credentialId（upsertCentralCache 之后补挂，upsertCentralCache 不动 credentialId 语义不变）；他人/不存在 → throw", async () => {
    prismaStub.testCase.findFirst.mockResolvedValueOnce(
      makeCaseRow({ id: 1, centralId: "ct-1" }),
    );
    prismaStub.testCase.update.mockResolvedValue(
      makeCaseRow({ id: 1, credentialId: 9 }),
    );
    await expect(
      UitestRepo.attachCaseCredential(1, UID, 9),
    ).resolves.toBeUndefined();
    expect(prismaStub.testCase.findFirst).toHaveBeenCalledWith({
      where: { id: 1, userId: UID },
      select: { id: true },
    });
    expect(prismaStub.testCase.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { credentialId: 9 },
    });

    prismaStub.testCase.findFirst.mockResolvedValueOnce(null);
    await expect(UitestRepo.attachCaseCredential(99, UID, 9)).rejects.toThrow(
      "uitest case 99 not found",
    );
    expect(prismaStub.testCase.update).toHaveBeenCalledTimes(1);
  });

  it("getCredential：select 带 name（上传编排缺省团队名数据源）与 sealedBlob", async () => {
    prismaStub.credentialRecord.findFirst.mockResolvedValueOnce({
      name: "后台登录态",
      sealedBlob: "enc:v1:AAAA",
    });
    await expect(UitestRepo.getCredential(UID, 5)).resolves.toEqual({
      name: "后台登录态",
      sealedBlob: "enc:v1:AAAA",
    });
    expect(prismaStub.credentialRecord.findFirst).toHaveBeenCalledWith({
      where: { id: 5, userId: UID },
      select: { name: true, sealedBlob: true },
    });
  });
});

/** 目录行夹具（testFolder，DR 批1 v20） */
function folderRow(overrides: Partial<TestFolderRow> = {}): TestFolderRow {
  return {
    id: 3,
    userId: UID,
    workspaceId: 7,
    parentId: 0,
    name: "登录流程",
    createdAt: new Date("2026-12-19T00:00:00Z"),
    updatedAt: new Date("2026-12-19T00:00:00Z"),
    ...overrides,
  };
}

/** 唯一约束冲突（Prisma P2002——testFolder 的唯一索引只有同层不重名一条） */
const uniqueViolation = () =>
  Object.assign(new Error("Unique constraint failed"), { code: "P2002" });

/** 目录与本地字段（DR 批1 Task 4，spec 2026-12-19 DR10–DR12/DR59/DR70）：
 *  目录 CRUD 的归属、同层重名、深度上限、删除三步；folderId / priority
 *  走一条裸 SQL 批量写（不刷新 updatedAt）。上级链用 findFirst 的 Once
 *  队列表达（mock 层不走 where 过滤——每条 Once 即一次上溯）。 */
describe("目录与本地字段（DR 批1 Task 4）", () => {
  beforeEach(() => {
    // clearAllMocks 只清 calls 不清实现/Once——本组逐测还原缺省，防上一测
    // 的返回值/Once 队列窜位
    for (const fn of [
      prismaStub.testFolder.findFirst,
      prismaStub.testFolder.findMany,
      prismaStub.testFolder.create,
      prismaStub.testFolder.update,
      prismaStub.testFolder.updateMany,
      prismaStub.testFolder.deleteMany,
      prismaStub.$executeRawUnsafe,
    ]) {
      fn.mockReset();
    }
  });

  it("listFolders：按 userId+workspaceId 过滤，parentId 升序、同级 name 升序；getFolder 按 {id,userId} 查、查无返回 null", async () => {
    prismaStub.testFolder.findMany.mockResolvedValue([folderRow()]);
    expect(await UitestRepo.listFolders(UID, 7)).toEqual([folderRow()]);
    expect(prismaStub.testFolder.findMany).toHaveBeenCalledWith({
      where: { userId: UID, workspaceId: 7 },
      orderBy: [{ parentId: "asc" }, { name: "asc" }],
    });
    prismaStub.testFolder.findFirst
      .mockResolvedValueOnce(folderRow())
      .mockResolvedValueOnce(null);
    expect(await UitestRepo.getFolder(3, UID)).toEqual(folderRow());
    // 换个 userId 查同一 id → null（归属在 where 里，他人的目录不回行）
    expect(await UitestRepo.getFolder(3, 4)).toBeNull();
    expect(prismaStub.testFolder.findFirst).toHaveBeenLastCalledWith({
      where: { id: 3, userId: 4 },
    });
  });

  it("createFolder：根下建目录；同层重名（P2002）转成可读错误", async () => {
    prismaStub.testFolder.create.mockResolvedValue(folderRow());
    expect(
      await UitestRepo.createFolder({
        userId: UID,
        workspaceId: 7,
        parentId: 0,
        name: "登录流程",
      }),
    ).toMatchObject({ id: 3 });
    expect(prismaStub.testFolder.create).toHaveBeenCalledWith({
      data: { userId: UID, workspaceId: 7, parentId: 0, name: "登录流程" },
    });
    // 根下建目录不查任何目录行
    expect(prismaStub.testFolder.findFirst).not.toHaveBeenCalled();
    prismaStub.testFolder.create.mockRejectedValueOnce(uniqueViolation());
    await expect(
      UitestRepo.createFolder({
        userId: UID,
        workspaceId: 7,
        parentId: 0,
        name: "登录流程",
      }),
    ).rejects.toThrow("同一目录下已有同名目录");
  });

  it("createFolder：上级目录不存在、或不属于当前工作空间 → 拒绝", async () => {
    prismaStub.testFolder.findFirst.mockResolvedValueOnce(null);
    await expect(
      UitestRepo.createFolder({
        userId: UID,
        workspaceId: 7,
        parentId: 9,
        name: "子",
      }),
    ).rejects.toThrow("上级目录不存在");
    prismaStub.testFolder.findFirst.mockResolvedValueOnce(
      folderRow({ id: 9, workspaceId: 8 }),
    );
    await expect(
      UitestRepo.createFolder({
        userId: UID,
        workspaceId: 7,
        parentId: 9,
        name: "子",
      }),
    ).rejects.toThrow("上级目录不属于当前工作空间");
    expect(prismaStub.testFolder.create).not.toHaveBeenCalled();
  });

  it("createFolder：上级归属查询按 {id, userId}——他人的上级目录与不存在同报，不泄露存在性", async () => {
    prismaStub.testFolder.findFirst.mockResolvedValueOnce(null);
    await expect(
      UitestRepo.createFolder({
        userId: UID,
        workspaceId: 7,
        parentId: 9,
        name: "子",
      }),
    ).rejects.toThrow("上级目录不存在");
    expect(prismaStub.testFolder.findFirst).toHaveBeenCalledWith({
      where: { id: 9, userId: UID },
    });
  });

  it("createFolder：第 4 层下再建子目录被拒；第 3 层下可以", async () => {
    prismaStub.testFolder.findFirst
      .mockResolvedValueOnce(folderRow({ id: 4, parentId: 3 }))
      .mockResolvedValueOnce(folderRow({ id: 3, parentId: 2 }))
      .mockResolvedValueOnce(folderRow({ id: 2, parentId: 1 }))
      .mockResolvedValueOnce(folderRow({ id: 1, parentId: 0 }));
    await expect(
      UitestRepo.createFolder({
        userId: UID,
        workspaceId: 7,
        parentId: 4,
        name: "太深",
      }),
    ).rejects.toThrow("目录层级不能超过 4 层");
    expect(prismaStub.testFolder.create).not.toHaveBeenCalled();
    prismaStub.testFolder.findFirst
      .mockResolvedValueOnce(folderRow({ id: 3, parentId: 2 }))
      .mockResolvedValueOnce(folderRow({ id: 2, parentId: 1 }))
      .mockResolvedValueOnce(folderRow({ id: 1, parentId: 0 }));
    prismaStub.testFolder.create.mockResolvedValue(folderRow());
    await UitestRepo.createFolder({
      userId: UID,
      workspaceId: 7,
      parentId: 3,
      name: "第四层",
    });
    expect(prismaStub.testFolder.create).toHaveBeenCalledTimes(1);
  });

  it("createFolder：上级链比上限还深（数据异常）或成环 → 上溯步数封顶后同样报超限，不死循环", async () => {
    // 5 层链：上级在第 5 层——正常路径建不出来（parentId 只在建目录与
    // 删目录上移两处写入、都指向上级），只在库被外部改坏时出现
    prismaStub.testFolder.findFirst
      .mockResolvedValueOnce(folderRow({ id: 5, parentId: 4 }))
      .mockResolvedValueOnce(folderRow({ id: 4, parentId: 3 }))
      .mockResolvedValueOnce(folderRow({ id: 3, parentId: 2 }))
      .mockResolvedValueOnce(folderRow({ id: 2, parentId: 1 }))
      .mockResolvedValueOnce(folderRow({ id: 1, parentId: 0 }));
    await expect(
      UitestRepo.createFolder({
        userId: UID,
        workspaceId: 7,
        parentId: 5,
        name: "更深",
      }),
    ).rejects.toThrow("目录层级不能超过 4 层");
    expect(prismaStub.testFolder.create).not.toHaveBeenCalled();
    // 上级与其祖先逐级各查一次，且每一次都带 userId——漏传时 Prisma 把
    // undefined 当「不过滤」，别人的目录行也能被当成自己的祖先
    // （calls 的元素是 any[]，解构成元组类型过不了类型检查——按 call[0] 取）
    expect(
      prismaStub.testFolder.findFirst.mock.calls.map(
        (call) => (call[0] as { where: { id: number; userId: number } }).where,
      ),
    ).toEqual([
      { id: 5, userId: UID },
      { id: 4, userId: UID },
      { id: 3, userId: UID },
      { id: 2, userId: UID },
      { id: 1, userId: UID },
    ]);
    // 成环：每一级都指回环内（findFirst 恒回同一行）——上溯至多再走
    // FOLDER_MAX_DEPTH 步即收口
    prismaStub.testFolder.findFirst.mockReset();
    prismaStub.testFolder.findFirst.mockResolvedValue(
      folderRow({ id: 6, parentId: 7 }),
    );
    await expect(
      UitestRepo.createFolder({
        userId: UID,
        workspaceId: 7,
        parentId: 7,
        name: "环",
      }),
    ).rejects.toThrow("目录层级不能超过 4 层");
    expect(prismaStub.testFolder.findFirst).toHaveBeenCalledTimes(5);
  });

  it("createFolder：上级的祖先行缺失（孤儿链，数据异常）→ 数到哪儿算哪儿，不误报超限", async () => {
    prismaStub.testFolder.findFirst
      .mockResolvedValueOnce(folderRow({ id: 9, parentId: 404 }))
      .mockResolvedValueOnce(null);
    prismaStub.testFolder.create.mockResolvedValue(folderRow({ id: 10 }));
    await expect(
      UitestRepo.createFolder({
        userId: UID,
        workspaceId: 7,
        parentId: 9,
        name: "子",
      }),
    ).resolves.toMatchObject({ id: 10 });
  });

  it("renameFolder：归属校验；同层已有同名 → 报重名；正常改名", async () => {
    prismaStub.testFolder.findFirst.mockResolvedValueOnce(null);
    await expect(UitestRepo.renameFolder(9, UID, "新名")).rejects.toThrow(
      "目录不存在或无权访问",
    );
    prismaStub.testFolder.findFirst
      .mockResolvedValueOnce(folderRow({ id: 9, name: "旧名" }))
      .mockResolvedValueOnce(folderRow({ id: 8, name: "新名" }));
    await expect(UitestRepo.renameFolder(9, UID, "新名")).rejects.toThrow(
      "同一目录下已有同名目录",
    );
    expect(prismaStub.testFolder.update).not.toHaveBeenCalled();
    prismaStub.testFolder.findFirst
      .mockResolvedValueOnce(folderRow({ id: 9, name: "旧名" }))
      .mockResolvedValueOnce(null);
    prismaStub.testFolder.update.mockResolvedValue(
      folderRow({ id: 9, name: "新名" }),
    );
    expect(await UitestRepo.renameFolder(9, UID, "新名")).toMatchObject({
      name: "新名",
    });
    expect(prismaStub.testFolder.update).toHaveBeenCalledWith({
      where: { id: 9 },
      data: { name: "新名" },
    });
  });

  it("renameFolder：重名预查限定同用户/同工作空间/同父目录/同名/异 id；非唯一冲突的错误原样上抛", async () => {
    prismaStub.testFolder.findFirst
      .mockResolvedValueOnce(folderRow({ id: 9, name: "旧名" }))
      .mockResolvedValueOnce(null);
    prismaStub.testFolder.update.mockRejectedValueOnce(new Error("db locked"));
    await expect(UitestRepo.renameFolder(9, UID, "新名")).rejects.toThrow(
      "db locked",
    );
    expect(prismaStub.testFolder.findFirst).toHaveBeenNthCalledWith(2, {
      where: {
        userId: UID,
        workspaceId: 7,
        parentId: 0,
        name: "新名",
        id: { not: 9 },
      },
      select: { id: true },
    });
    // 并发双改名：预查都没查到、后写的一方撞唯一索引 → 同样转重名文案
    prismaStub.testFolder.findFirst
      .mockResolvedValueOnce(folderRow({ id: 9, name: "旧名" }))
      .mockResolvedValueOnce(null);
    prismaStub.testFolder.update.mockRejectedValueOnce(uniqueViolation());
    await expect(UitestRepo.renameFolder(9, UID, "新名")).rejects.toThrow(
      "同一目录下已有同名目录",
    );
  });

  it("deleteFolder：目录下用例移到未分组（原生 SQL，不刷新 updatedAt）、子目录上移、删目录；目录不存在返回两个 0", async () => {
    prismaStub.testFolder.findFirst.mockResolvedValue(
      folderRow({ id: 9, parentId: 4 }),
    );
    // 预检两次查询（子目录名 / 上级目录下除自己以外的目录名）无交集
    prismaStub.testFolder.findMany
      .mockResolvedValueOnce([{ name: "子A" }])
      .mockResolvedValueOnce([{ name: "叔A" }]);
    prismaStub.$executeRawUnsafe.mockResolvedValue(3);
    prismaStub.testFolder.updateMany.mockResolvedValue({ count: 2 });
    expect(await UitestRepo.deleteFolder(9, UID)).toEqual({
      movedCases: 3,
      movedFolders: 2,
    });
    expect(prismaStub.$executeRawUnsafe).toHaveBeenCalledWith(
      "UPDATE testCase SET folderId = NULL WHERE folderId = ?",
      9,
    );
    expect(prismaStub.testFolder.updateMany).toHaveBeenCalledWith({
      where: { parentId: 9 },
      data: { parentId: 4 },
    });
    expect(prismaStub.testFolder.deleteMany).toHaveBeenCalledWith({
      where: { id: 9 },
    });
    // 事务内顺序：目录行先删、子目录后上移——唯一索引按语句执行当时的行
    // 判定，被删目录自己的那行还在时，与它同名的子目录上移就撞它
    expect(
      prismaStub.testFolder.deleteMany.mock.invocationCallOrder[0],
    ).toBeLessThan(
      prismaStub.testFolder.updateMany.mock.invocationCallOrder[0]!,
    );
    expect(prismaStub.testCase.updateMany).not.toHaveBeenCalled();
    prismaStub.testFolder.findFirst.mockResolvedValue(null);
    expect(await UitestRepo.deleteFolder(99, UID)).toEqual({
      movedCases: 0,
      movedFolders: 0,
    });
    expect(prismaStub.$transaction).toHaveBeenCalledTimes(1);
    // 归属查询按 {id, userId}——他人的目录与不存在同走「两个 0」
    expect(prismaStub.testFolder.findFirst).toHaveBeenLastCalledWith({
      where: { id: 99, userId: UID },
    });
  });

  it("deleteFolder：子目录上移后与上级目录下的目录（叔目录）重名 → 进事务前预检，抛带名字的可读错误、不动库（DR11：重名报错、不自动改名）", async () => {
    prismaStub.testFolder.findFirst.mockResolvedValue(
      folderRow({ id: 9, parentId: 4, name: "支付" }),
    );
    // 两次 findMany：被删目录的子目录名 / 上级目录下除自己以外的目录名
    prismaStub.testFolder.findMany
      .mockResolvedValueOnce([{ name: "退款" }, { name: "登录" }])
      .mockResolvedValueOnce([
        { name: "对账" },
        { name: "登录" },
        { name: "退款" },
      ]);
    await expect(UitestRepo.deleteFolder(9, UID)).rejects.toThrow(
      "子目录「登录」「退款」上移后与上级目录下的目录重名，请先重命名",
    );
    // 不进事务：用例与目录行都不动
    expect(prismaStub.$transaction).not.toHaveBeenCalled();
    expect(prismaStub.$executeRawUnsafe).not.toHaveBeenCalled();
    expect(prismaStub.testFolder.updateMany).not.toHaveBeenCalled();
    expect(prismaStub.testFolder.deleteMany).not.toHaveBeenCalled();
    // 两侧都按用户 + 工作空间收窄；上级那一侧排除被删目录自己
    expect(prismaStub.testFolder.findMany).toHaveBeenNthCalledWith(1, {
      where: { userId: UID, workspaceId: 7, parentId: 9 },
      select: { name: true },
    });
    expect(prismaStub.testFolder.findMany).toHaveBeenNthCalledWith(2, {
      where: { userId: UID, workspaceId: 7, parentId: 4, id: { not: 9 } },
      select: { name: true },
    });
  });

  it("deleteFolder：子目录与被删目录自己同名不算撞（删掉后那个名字就空出来了）→ 照常删、子目录上移", async () => {
    prismaStub.testFolder.findFirst.mockResolvedValue(
      folderRow({ id: 9, parentId: 4, name: "支付" }),
    );
    prismaStub.testFolder.findMany.mockResolvedValueOnce([{ name: "支付" }]);
    // 上级那一侧的桩照 where.id.not 过滤：查询没排除被删目录自己时，它的
    // 同名行会回到结果里、被当成撞名
    prismaStub.testFolder.findMany.mockImplementationOnce(
      async (args: { where: { id?: { not?: number } } }) => {
        const not = args.where.id?.not;
        return [
          { id: 9, name: "支付" },
          { id: 12, name: "对账" },
        ]
          .filter((folder) => folder.id !== not)
          .map((folder) => ({ name: folder.name }));
      },
    );
    prismaStub.$executeRawUnsafe.mockResolvedValue(0);
    prismaStub.testFolder.updateMany.mockResolvedValue({ count: 1 });
    expect(await UitestRepo.deleteFolder(9, UID)).toEqual({
      movedCases: 0,
      movedFolders: 1,
    });
    expect(prismaStub.$transaction).toHaveBeenCalledTimes(1);
  });

  it("deleteFolder：事务里子目录上移撞唯一索引（预检之后的并发窄窗）→ P2002 转成不带名字的可读错误；非 P2002 的错误原样上抛", async () => {
    prismaStub.testFolder.findFirst.mockResolvedValue(
      folderRow({ id: 9, parentId: 4 }),
    );
    prismaStub.testFolder.findMany.mockResolvedValue([]);
    prismaStub.testFolder.updateMany.mockRejectedValueOnce(uniqueViolation());
    await expect(UitestRepo.deleteFolder(9, UID)).rejects.toThrow(
      "子目录上移后与上级目录下的目录重名，请先重命名",
    );
    prismaStub.testFolder.updateMany.mockRejectedValueOnce(
      new Error("database is locked"),
    );
    await expect(UitestRepo.deleteFolder(9, UID)).rejects.toThrow(
      "database is locked",
    );
  });

  it("setCasesFolder / setCasesPriority：一条原生 SQL，按 userId + workspaceId 过滤，返回更新行数", async () => {
    prismaStub.testFolder.findFirst.mockResolvedValue(folderRow({ id: 9 }));
    prismaStub.$executeRawUnsafe.mockResolvedValue(2);
    expect(await UitestRepo.setCasesFolder(UID, 7, [1, 2, 3], 9)).toBe(2);
    expect(prismaStub.$executeRawUnsafe).toHaveBeenCalledWith(
      "UPDATE testCase SET folderId = ? WHERE userId = ? AND workspaceId = ? AND id IN (?, ?, ?)",
      9,
      UID,
      7,
      1,
      2,
      3,
    );
    expect(await UitestRepo.setCasesPriority(UID, 7, [1], 2)).toBe(2);
    expect(prismaStub.$executeRawUnsafe).toHaveBeenLastCalledWith(
      "UPDATE testCase SET priority = ? WHERE userId = ? AND workspaceId = ? AND id IN (?)",
      2,
      UID,
      7,
      1,
    );
    // 移到未分组（folderId=null）不校验目录
    expect(await UitestRepo.setCasesFolder(UID, 7, [1], null)).toBe(2);
    expect(prismaStub.$executeRawUnsafe.mock.calls.at(-1)!.slice(1)).toEqual([
      null,
      UID,
      7,
      1,
    ]);
    // 语句只写目标列：不碰 updatedAt，也不经 Prisma update 族（会连带翻新）
    for (const call of prismaStub.$executeRawUnsafe.mock.calls) {
      expect(String(call[0])).not.toContain("updatedAt");
    }
    expect(prismaStub.testCase.updateMany).not.toHaveBeenCalled();
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  });

  it("setCasesFolder / setCasesPriority：workspaceId 既在 SQL 文本里又走绑定参数（归属按 userId + workspaceId，DR66）", async () => {
    prismaStub.testFolder.findFirst.mockResolvedValue(folderRow({ id: 9 }));
    prismaStub.$executeRawUnsafe.mockResolvedValue(1);
    await UitestRepo.setCasesFolder(UID, 7, [1], 9);
    await UitestRepo.setCasesPriority(UID, 8, [2], 1);
    const calls = prismaStub.$executeRawUnsafe.mock.calls as [
      string,
      ...unknown[],
    ][];
    for (const [sql] of calls) {
      expect(sql).toContain(
        "WHERE userId = ? AND workspaceId = ? AND id IN (?)",
      );
      // 值不拼进 SQL：文本里没有任何数字——workspaceId 7/8 与其余实参都只在
      // 绑定参数里
      expect(sql).not.toMatch(/\d/);
    }
    expect(calls[0]!.slice(1)).toEqual([9, UID, 7, 1]);
    expect(calls[1]!.slice(1)).toEqual([1, UID, 8, 2]);
  });

  it("setCasesFolder：目标目录不存在或不属于该工作空间 → 抛错，不写", async () => {
    prismaStub.testFolder.findFirst.mockResolvedValue(null);
    await expect(UitestRepo.setCasesFolder(UID, 7, [1], 99)).rejects.toThrow(
      "目录不存在或无权访问",
    );
    expect(prismaStub.$executeRawUnsafe).not.toHaveBeenCalled();
    // 归属按 id+userId+workspaceId 三键——同用户的他空间目录也算无权
    expect(prismaStub.testFolder.findFirst).toHaveBeenCalledWith({
      where: { id: 99, userId: UID, workspaceId: 7 },
      select: { id: true },
    });
  });

  it("setCasesPriority：占位符按 id 个数生成，id 全走绑定参数不拼进 SQL", async () => {
    const ids = [1, 2, 3, 4, 5];
    await UitestRepo.setCasesPriority(UID, 7, ids, 0);
    const [sql, ...params] = prismaStub.$executeRawUnsafe.mock.calls[0]!;
    expect(sql).toBe(
      "UPDATE testCase SET priority = ? WHERE userId = ? AND workspaceId = ? AND id IN (?, ?, ?, ?, ?)",
    );
    expect(params).toEqual([0, UID, 7, ...ids]);
  });

  it("setCasesFolder / setCasesPriority：caseIds 为空 → 返回 0 且不发语句（空 IN 列表是 SQL 语法错）", async () => {
    expect(await UitestRepo.setCasesPriority(UID, 7, [], 1)).toBe(0);
    expect(await UitestRepo.setCasesFolder(UID, 7, [], null)).toBe(0);
    expect(prismaStub.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it("getCaseOwnership：按 {id, userId} 只取 id 与 centralId；非本人/不存在 → null", async () => {
    prismaStub.testCase.findFirst
      .mockResolvedValueOnce({ id: 5, centralId: "c-1" })
      .mockResolvedValueOnce(null);
    expect(await UitestRepo.getCaseOwnership(5, UID)).toEqual({
      id: 5,
      centralId: "c-1",
    });
    expect(await UitestRepo.getCaseOwnership(5, 99)).toBeNull();
    expect(prismaStub.testCase.findFirst).toHaveBeenLastCalledWith({
      where: { id: 5, userId: 99 },
      select: { id: true, centralId: true },
    });
  });
});

/** 新建带目录与优先级、复制用例（DR 批1 Task 5，spec 2026-12-19 DR26/DR66/
 *  DR67）：createCase 的 folderId / priority 是可选键（有值才落键——归属由
 *  调用方校验，createCase 自己不查目录）；duplicateCase 复制出私有行。通道面
 *  在 uitest-ipc.test 同名 describe。 */
describe("新建带目录与优先级、复制用例（DR 批1 Task 5）", () => {
  beforeEach(() => {
    // clearAllMocks 只清 calls 不清实现/Once——本组逐测还原缺省，防上一测
    // 的返回值/Once 队列窜位
    for (const fn of [
      prismaStub.testCase.findFirst,
      prismaStub.testCase.create,
      prismaStub.testFolder.findFirst,
    ]) {
      fn.mockReset();
    }
  });

  it("createCase：folderId / priority 有值才落键", async () => {
    prismaStub.testCase.create.mockResolvedValue(makeCaseRow());
    await UitestRepo.createCase({
      userId: UID,
      workspaceId: 7,
      name: "a",
      stepsJson: "[]",
      folderId: 4,
      priority: 2,
    });
    expect(prismaStub.testCase.create.mock.calls[0]![0].data).toMatchObject({
      folderId: 4,
      priority: 2,
    });
    await UitestRepo.createCase({
      userId: UID,
      workspaceId: 7,
      name: "b",
      stepsJson: "[]",
    });
    expect(
      prismaStub.testCase.create.mock.calls[1]![0].data,
    ).not.toHaveProperty("folderId");
    expect(
      prismaStub.testCase.create.mock.calls[1]![0].data,
    ).not.toHaveProperty("priority");
    // 只落键不查目录：目标目录的归属由调用方（uitest:caseCreate / duplicateCase）校验
    expect(prismaStub.testFolder.findFirst).not.toHaveBeenCalled();
  });

  it("createCase：priority=0 是 P0，照落键——「有值」判的是给没给，不是真值", async () => {
    prismaStub.testCase.create.mockResolvedValue(makeCaseRow({ priority: 0 }));
    await UitestRepo.createCase({
      userId: UID,
      workspaceId: 7,
      name: "a",
      stepsJson: "[]",
      priority: 0,
    });
    expect(prismaStub.testCase.create.mock.calls[0]![0].data).toHaveProperty(
      "priority",
      0,
    );
  });

  it("duplicateCase：照抄内容、凭据、目录、优先级，用新名字，不带 centralId；源用例不存在时报错", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({
        id: 1,
        name: "登录冒烟",
        folderId: 4,
        priority: 1,
        credentialId: 5,
        tagsJson: '["冒烟"]',
        configJson: '{"vars":{"u":"a"}}',
      }),
    );
    prismaStub.testCase.create.mockResolvedValue(makeCaseRow({ id: 2 }));
    await UitestRepo.duplicateCase(1, UID, { name: "登录冒烟 (副本)" });
    expect(prismaStub.testCase.findFirst).toHaveBeenCalledWith({
      where: { id: 1, userId: UID },
    });
    const data = prismaStub.testCase.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({
      userId: UID,
      workspaceId: 7,
      name: "登录冒烟 (副本)",
      stepsJson: "[]",
      folderId: 4,
      priority: 1,
      credentialId: 5,
      tagsJson: '["冒烟"]',
      configJson: '{"vars":{"u":"a"}}',
    });
    expect(data).not.toHaveProperty("centralId");
    // 照抄的源目录不再查一遍（它写入时就过过归属校验）
    expect(prismaStub.testFolder.findFirst).not.toHaveBeenCalled();
    // 副本的版本是第 1 版、来源 human（DR61：复制是界面写径——版本号不照抄
    // 源行，也不因源行是团队只读行而记 team）
    expect(prismaStub.testCaseVersion.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ caseId: 2, version: 1, source: "human" }),
    });
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    await expect(
      UitestRepo.duplicateCase(9, UID, { name: "x" }),
    ).rejects.toThrow("uitest case 9 not found");
  });

  it("duplicateCase：描述、入口地址、步骤原样带过去；源上为 null 的照旧落 null", async () => {
    prismaStub.testCase.create.mockResolvedValue(makeCaseRow({ id: 2 }));
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({
        id: 1,
        description: "下单主流程",
        baseUrl: "http://example.com",
        stepsJson: '[{"kind":"goto","url":"/"}]',
      }),
    );
    await UitestRepo.duplicateCase(1, UID, { name: "副本" });
    expect(prismaStub.testCase.create.mock.calls[0]![0].data).toMatchObject({
      description: "下单主流程",
      baseUrl: "http://example.com",
      stepsJson: '[{"kind":"goto","url":"/"}]',
    });
    prismaStub.testCase.findFirst.mockResolvedValue(makeCaseRow({ id: 3 }));
    await UitestRepo.duplicateCase(3, UID, { name: "副本" });
    expect(prismaStub.testCase.create.mock.calls[1]![0].data).toMatchObject({
      description: null,
      baseUrl: null,
    });
  });

  it("duplicateCase：没给 folderId 就照抄源目录；源在未分组则副本也不落键，全程不查目录；给了就用给的那个", async () => {
    prismaStub.testFolder.findFirst.mockResolvedValue(folderRow({ id: 9 }));
    prismaStub.testCase.create.mockResolvedValue(makeCaseRow({ id: 2 }));
    // 源在目录 4：不传 folderId → 副本落在目录 4
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ id: 1, folderId: 4 }),
    );
    await UitestRepo.duplicateCase(1, UID, { name: "副本" });
    expect(prismaStub.testCase.create.mock.calls[0]![0].data).toHaveProperty(
      "folderId",
      4,
    );
    // 源在未分组、优先级未设置：不传 → 两个键都不落（列默认 null）
    prismaStub.testCase.findFirst.mockResolvedValue(makeCaseRow({ id: 3 }));
    await UitestRepo.duplicateCase(3, UID, { name: "副本" });
    expect(
      prismaStub.testCase.create.mock.calls[1]![0].data,
    ).not.toHaveProperty("folderId");
    expect(
      prismaStub.testCase.create.mock.calls[1]![0].data,
    ).not.toHaveProperty("priority");
    expect(prismaStub.testFolder.findFirst).not.toHaveBeenCalled();
    // 源在未分组、指定目标目录 9（本人、同一工作空间）：副本落目录 9
    await UitestRepo.duplicateCase(3, UID, { name: "副本", folderId: 9 });
    expect(prismaStub.testCase.create.mock.calls[2]![0].data).toHaveProperty(
      "folderId",
      9,
    );
    expect(prismaStub.testFolder.findFirst).toHaveBeenCalledWith({
      where: { id: 9, userId: UID },
    });
  });

  it("duplicateCase：folderId 传 null → 副本放到未分组（不落 folderId 键、不查目录），源在目录里也一样", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ id: 1, folderId: 4, priority: 1 }),
    );
    prismaStub.testCase.create.mockResolvedValue(makeCaseRow({ id: 2 }));
    await UitestRepo.duplicateCase(1, UID, { name: "副本", folderId: null });
    const data = prismaStub.testCase.create.mock.calls[0]![0].data;
    expect(data).not.toHaveProperty("folderId");
    expect(data).toMatchObject({ name: "副本", priority: 1 });
    // null 不是「指定目录」：不查目录
    expect(prismaStub.testFolder.findFirst).not.toHaveBeenCalled();
  });

  it("duplicateCase：团队只读行（centralId 非空）也能复制——副本是私有行，不照抄 centralId / 启停状态 / 最近结果", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({
        id: 1,
        centralId: "c-1",
        enabled: false,
        lastRunId: 11,
        lastRunStatus: "failed",
        version: 3,
      }),
    );
    prismaStub.testCase.create.mockResolvedValue(makeCaseRow({ id: 2 }));
    const copy = await UitestRepo.duplicateCase(1, UID, {
      name: "登录冒烟 (副本)",
    });
    expect(copy).toMatchObject({ id: 2 });
    const data = prismaStub.testCase.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({ name: "登录冒烟 (副本)", stepsJson: "[]" });
    for (const key of [
      "centralId",
      "enabled",
      "lastRunId",
      "lastRunStatus",
      "lastRunAt",
      "version",
      "createdBySessionId",
    ]) {
      expect(data).not.toHaveProperty(key);
    }
  });

  it("duplicateCase：凭据两列都照抄——源只带登录态文件路径（vault 之前的老用例）→ 副本带该路径、不带 credentialId 键；两列都有 → 都带；都没有 → 都不落键", async () => {
    prismaStub.testCase.create.mockResolvedValue(makeCaseRow({ id: 2 }));
    // 老用例：没有 vault 凭据，只有登录态文件路径（读侧 resolveStorageState
    // 回落 relPath）——不照抄的话副本能建出来，但重放时静默变成匿名
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({
        id: 1,
        storageStateRelPath: "uitest/storage-states/legacy.json",
      }),
    );
    await UitestRepo.duplicateCase(1, UID, { name: "副本" });
    const legacy = prismaStub.testCase.create.mock.calls[0]![0].data;
    expect(legacy).toHaveProperty(
      "storageStateRelPath",
      "uitest/storage-states/legacy.json",
    );
    expect(legacy).not.toHaveProperty("credentialId");

    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({
        id: 3,
        credentialId: 5,
        storageStateRelPath: "uitest/storage-states/both.json",
      }),
    );
    await UitestRepo.duplicateCase(3, UID, { name: "副本" });
    expect(prismaStub.testCase.create.mock.calls[1]![0].data).toMatchObject({
      credentialId: 5,
      storageStateRelPath: "uitest/storage-states/both.json",
    });

    prismaStub.testCase.findFirst.mockResolvedValue(makeCaseRow({ id: 4 }));
    await UitestRepo.duplicateCase(4, UID, { name: "副本" });
    const neither = prismaStub.testCase.create.mock.calls[2]![0].data;
    expect(neither).not.toHaveProperty("credentialId");
    expect(neither).not.toHaveProperty("storageStateRelPath");
  });

  it("归属：duplicateCase 的源用例是别人的/不存在 → 报 not found，不查目录、不建行", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    await expect(
      UitestRepo.duplicateCase(9, UID, { name: "x", folderId: 4 }),
    ).rejects.toThrow("uitest case 9 not found");
    // 归属在 where 里：他人的用例与不存在同报（不泄露存在性）
    expect(prismaStub.testCase.findFirst).toHaveBeenCalledWith({
      where: { id: 9, userId: UID },
    });
    expect(prismaStub.testFolder.findFirst).not.toHaveBeenCalled();
    expect(prismaStub.testCase.create).not.toHaveBeenCalled();
  });

  it("归属：duplicateCase 指定的目标目录是别人的/不存在，或是本人另一工作空间的 → 报「目录不存在或无权访问」，不建行（DR66）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ id: 1, workspaceId: 7 }),
    );
    // 他人的目录与不存在同报：归属查询按 {id, userId} 查无
    prismaStub.testFolder.findFirst.mockResolvedValueOnce(null);
    await expect(
      UitestRepo.duplicateCase(1, UID, { name: "x", folderId: 9 }),
    ).rejects.toThrow("目录不存在或无权访问");
    expect(prismaStub.testFolder.findFirst).toHaveBeenCalledWith({
      where: { id: 9, userId: UID },
    });
    // 本人的目录，但在另一个工作空间——副本落在源用例的工作空间，目录须同空间
    prismaStub.testFolder.findFirst.mockResolvedValueOnce(
      folderRow({ id: 9, workspaceId: 8 }),
    );
    await expect(
      UitestRepo.duplicateCase(1, UID, { name: "x", folderId: 9 }),
    ).rejects.toThrow("目录不存在或无权访问");
    expect(prismaStub.testCase.create).not.toHaveBeenCalled();
  });
});

/** 版本记录（DR 批1 Task 6，spec 2026-12-19 DR61/DR62/DR64/DR65）：内容字段
 *  （name / baseUrl / description / stepsJson / configJson / tagsJson）变了才
 *  产生版本——产生时用例行 version 自增，版本行的 version 等于加一后的值、
 *  存更新后的完整快照；来源由调用方经 opts.versionSource 传入，缺省 human
 *  （save_case 传 ai / heal、团队拉取与同步记 team——通道面与工具面各在
 *  uitest-ipc-central.test / uitest-tools.test 钉）。启停、凭据引用、登录态
 *  文件路径这些非内容字段的变化不产生版本；版本写入与裁剪失败只记 warn，
 *  保存照常成功。 */
describe("版本记录（DR 批1 Task 6）", () => {
  /** updateCase 归属查询取回的行：只读标记 + 六个内容字段 */
  const CONTENT = {
    id: 1,
    stepsJson: "[]",
    centralId: null,
    name: "登录冒烟",
    baseUrl: null,
    description: null,
    tagsJson: null,
    configJson: null,
  };

  beforeEach(() => {
    // clearAllMocks 只清 calls 不清实现——本组会挂 mockRejectedValue（版本写
    // 失败），逐测还原缺省，防上一测的失败实现带进后面的用例
    for (const fn of [
      prismaStub.testCase.findFirst,
      prismaStub.testCase.update,
      prismaStub.credentialRecord.findFirst,
      prismaStub.testCaseVersion.create,
      prismaStub.testCaseVersion.deleteMany,
    ]) {
      fn.mockReset();
    }
  });

  it("createCase：落第 1 版，来源缺省 human，可指定 ai", async () => {
    prismaStub.testCase.create.mockResolvedValue(makeCaseRow());
    await UitestRepo.createCase({
      userId: UID,
      workspaceId: 7,
      name: "登录冒烟",
      stepsJson: "[]",
    });
    expect(prismaStub.testCaseVersion.create).toHaveBeenCalledWith({
      data: {
        userId: UID,
        caseId: 1,
        version: 1,
        source: "human",
        name: "登录冒烟",
        baseUrl: null,
        description: null,
        tagsJson: null,
        stepsJson: "[]",
        configJson: null,
      },
    });
    await UitestRepo.createCase(
      { userId: UID, workspaceId: 7, name: "登录冒烟", stepsJson: "[]" },
      { versionSource: "ai" },
    );
    expect(
      prismaStub.testCaseVersion.create.mock.calls[1]![0].data.source,
    ).toBe("ai");
  });

  it("updateCase：内容变了 → version 加一并落一版；只改启停、或内容没变 → 不动版本", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(CONTENT);
    // 桩回的是更新后的行（真库语义：name 已是「改名」、version 已加一）——
    // 版本快照取自这一行，桩若还回旧名字，「快照的 name 是新名」就无从证明
    prismaStub.testCase.update.mockResolvedValue(
      makeCaseRow({ name: "改名", version: 2 }),
    );
    await UitestRepo.updateCase(1, UID, { name: "改名" });
    expect(prismaStub.testCase.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { name: "改名", version: { increment: 1 } },
    });
    expect(prismaStub.testCaseVersion.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        version: 2,
        source: "human",
        name: "改名",
      }),
    });
    await UitestRepo.updateCase(1, UID, { enabled: false });
    expect(prismaStub.testCase.update).toHaveBeenLastCalledWith({
      where: { id: 1 },
      data: { enabled: false },
    });
    await UitestRepo.updateCase(1, UID, {
      name: "登录冒烟",
      configJson: null,
    });
    expect(prismaStub.testCase.update).toHaveBeenLastCalledWith({
      where: { id: 1 },
      data: { name: "登录冒烟", configJson: null },
    });
    expect(prismaStub.testCaseVersion.create).toHaveBeenCalledTimes(1);
  });

  it("updateCase：来源可指定 heal；版本超过 30 时删最旧的", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(CONTENT);
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow({ version: 31 }));
    await UitestRepo.updateCase(
      1,
      UID,
      { name: "改名" },
      { versionSource: "heal" },
    );
    expect(
      prismaStub.testCaseVersion.create.mock.calls[0]![0].data.source,
    ).toBe("heal");
    expect(prismaStub.testCaseVersion.deleteMany).toHaveBeenCalledWith({
      where: { caseId: 1, version: { lte: 1 } },
    });
  });

  it("版本行写失败：只记 warn，update 照常返回", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(CONTENT);
    const row = makeCaseRow({ version: 2 });
    prismaStub.testCase.update.mockResolvedValue(row);
    prismaStub.testCaseVersion.create.mockRejectedValue(new Error("disk full"));
    await expect(UitestRepo.updateCase(1, UID, { name: "改名" })).resolves.toBe(
      row,
    );
    expect(logMock.warn).toHaveBeenCalled();
  });

  it("deleteCase：事务里一并删版本行", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 1, centralId: null });
    prismaStub.testRun.findMany.mockResolvedValue([]);
    await UitestRepo.deleteCase(1, UID);
    expect(prismaStub.testCaseVersion.deleteMany).toHaveBeenCalledWith({
      where: { caseId: 1 },
    });
  });

  it("deleteCase：连带清 HAR 目录（清欠批 2026-12-28——基线同款口径：失败不阻断删除）", async () => {
    await withTmpDataRoot(async (root) => {
      // 第一次调用（用例 1）归属命中，第二次（用例 2）不命中 → 0
      prismaStub.testCase.findFirst
        .mockResolvedValueOnce({ id: 1, centralId: null })
        .mockResolvedValueOnce(null);
      prismaStub.testRun.findMany.mockResolvedValue([]);
      const harDir = path.join(root, "dev", "uitest", "har", "1");
      mkdirSync(harDir, { recursive: true });
      writeFileSync(path.join(harDir, "1700000000000.har"), "{}");
      await UitestRepo.deleteCase(1, UID);
      expect(existsSync(harDir)).toBe(false);
      // 目录本就不存在同样静默（rmSync force 语义）；非本人返回 0 不动文件
      await expect(UitestRepo.deleteCase(2, UID)).resolves.toBe(0);
    });
  });

  it("updateCase：显式传 null 清掉已有配置也算内容变化；只换凭据引用、清登录态文件路径不算", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue({
      ...CONTENT,
      configJson: '{"retryCount":1}',
      credentialId: 5,
    });
    prismaStub.credentialRecord.findFirst.mockResolvedValue({ id: 9 });
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow({ version: 2 }));
    await UitestRepo.updateCase(1, UID, { configJson: null });
    expect(prismaStub.testCase.update).toHaveBeenLastCalledWith({
      where: { id: 1 },
      data: { configJson: null, version: { increment: 1 } },
    });
    expect(prismaStub.testCaseVersion.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({ version: 2, configJson: null }),
    });
    // save_case 新铸凭据后的 patch 形态：凭据引用换新、登录态文件路径清空
    // ——都不是内容字段，update 照常、版本不动
    await UitestRepo.updateCase(1, UID, {
      credentialId: 9,
      storageStateRelPath: null,
    });
    expect(prismaStub.testCase.update).toHaveBeenLastCalledWith({
      where: { id: 1 },
      data: { credentialId: 9, storageStateRelPath: null },
    });
    expect(prismaStub.testCaseVersion.create).toHaveBeenCalledTimes(1);
  });

  it("updateCase：来源可指定 ai（save_case 非自愈的更新）；版本恰好 30 不裁剪", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(CONTENT);
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow({ version: 30 }));
    await UitestRepo.updateCase(
      1,
      UID,
      { name: "改名" },
      { versionSource: "ai" },
    );
    expect(prismaStub.testCaseVersion.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({ version: 30, source: "ai" }),
    });
    expect(prismaStub.testCaseVersion.deleteMany).not.toHaveBeenCalled();
  });

  // DR 批 3 终审修复波 F-08（DR62「内容字段变了才产生版本」）：可空的四个
  // 字段「空即 null」再比——createCase 不给的键落 null，而渲染层保存恒发
  // baseUrl: "" / description: "" / tagsJson: "[]"（回滚把 null 写回库里后
  // 同样如此），此前新建的空壳用例进编辑态点一次「保存」就多出第 2 版。
  // patch 仍原样转发（库里存 ""——不做落库归一，控制器裁定）
  it('updateCase：baseUrl "" / description "" / tagsJson "[]" 对 null 行不算内容变化——不加 version、不落版本行，patch 原样转发', async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(CONTENT);
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow());
    await UitestRepo.updateCase(1, UID, {
      baseUrl: "",
      description: "",
      tagsJson: "[]",
    });
    expect(prismaStub.testCase.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { baseUrl: "", description: "", tagsJson: "[]" },
    });
    expect(prismaStub.testCaseVersion.create).not.toHaveBeenCalled();
  });

  it('updateCase：configJson "" 对 null 行同理——不加 version、不落版本行', async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(CONTENT);
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow());
    await UitestRepo.updateCase(1, UID, { configJson: "" });
    expect(prismaStub.testCase.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { configJson: "" },
    });
    expect(prismaStub.testCaseVersion.create).not.toHaveBeenCalled();
  });

  it('updateCase：反向也成立——库里是 "" / "[]"，patch 给 null（回滚把 null 写回）不算内容变化；真改了值照常加一', async () => {
    prismaStub.testCase.findFirst.mockResolvedValue({
      ...CONTENT,
      baseUrl: "",
      description: "",
      tagsJson: "[]",
      configJson: "",
    });
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow({ version: 2 }));
    await UitestRepo.updateCase(1, UID, {
      baseUrl: null,
      description: null,
      tagsJson: null,
      configJson: null,
    });
    expect(prismaStub.testCase.update).toHaveBeenLastCalledWith({
      where: { id: 1 },
      data: {
        baseUrl: null,
        description: null,
        tagsJson: null,
        configJson: null,
      },
    });
    expect(prismaStub.testCaseVersion.create).not.toHaveBeenCalled();
    await UitestRepo.updateCase(1, UID, { baseUrl: "https://example.com" });
    expect(prismaStub.testCase.update).toHaveBeenLastCalledWith({
      where: { id: 1 },
      data: { baseUrl: "https://example.com", version: { increment: 1 } },
    });
  });

  it("版本行写失败：createCase 照常返回；裁剪失败：update 照常返回——都只记 warn", async () => {
    const row = makeCaseRow();
    prismaStub.testCase.create.mockResolvedValue(row);
    prismaStub.testCaseVersion.create.mockRejectedValue(new Error("disk full"));
    await expect(
      UitestRepo.createCase({
        userId: UID,
        workspaceId: 7,
        name: "登录冒烟",
        stepsJson: "[]",
      }),
    ).resolves.toBe(row);
    // warn 带步骤标签（DR 批1 终审修复：此前「写入或裁剪」合成一句，只靠
    // 异常文本区分是哪一步）——这一条是写版本行失败
    expect(logMock.warn).toHaveBeenCalledWith(
      expect.stringContaining("第 1 版版本行写入失败"),
    );
    expect(prismaStub.testCase.create).toHaveBeenCalledTimes(1);

    prismaStub.testCaseVersion.create.mockResolvedValue({});
    prismaStub.testCaseVersion.deleteMany.mockRejectedValue(
      new Error("database is locked"),
    );
    prismaStub.testCase.findFirst.mockResolvedValue(CONTENT);
    const updated = makeCaseRow({ version: 101 });
    prismaStub.testCase.update.mockResolvedValue(updated);
    await expect(UitestRepo.updateCase(1, UID, { name: "改名" })).resolves.toBe(
      updated,
    );
    expect(logMock.warn).toHaveBeenCalledTimes(2);
    // 第二条是裁剪失败
    expect(logMock.warn).toHaveBeenLastCalledWith(
      expect.stringContaining("第 101 版旧版本裁剪失败"),
    );
  });

  it("upsertCentralCache：建行落第 1 版（来源 team，快照取自六字段载荷）；刷新内容没变不产生版本，变了才加一并落一版", async () => {
    const input = {
      centralId: "ct-9",
      name: "下单链路",
      baseUrl: "https://shop.example.com",
      description: "中心同步",
      stepsJson: '[{"kind":"goto","url":"/"}]',
      tagsJson: '["冒烟"]',
    };
    // 建行：create 只 select id——快照的六个内容字段取自载荷
    prismaStub.testCase.findFirst.mockResolvedValueOnce(null);
    prismaStub.testCase.create.mockResolvedValue({ id: 42 });
    await UitestRepo.upsertCentralCache(UID, 7, input);
    expect(prismaStub.testCaseVersion.create).toHaveBeenCalledWith({
      data: {
        userId: UID,
        caseId: 42,
        version: 1,
        source: "team",
        name: "下单链路",
        baseUrl: "https://shop.example.com",
        description: "中心同步",
        tagsJson: '["冒烟"]',
        stepsJson: '[{"kind":"goto","url":"/"}]',
        configJson: null,
      },
    });

    // 刷新：载荷与缓存行内容一致（上面建出来的那一行）→ 六字段照写、版本不动
    const cached = makeCaseRow({ id: 42, ...input });
    prismaStub.testCase.findFirst.mockResolvedValue(cached);
    prismaStub.testCase.update.mockResolvedValue(cached);
    await UitestRepo.upsertCentralCache(UID, 7, input);
    expect(prismaStub.testCase.update).toHaveBeenLastCalledWith({
      where: { id: 42 },
      data: expect.objectContaining({ name: "下单链路" }),
    });
    expect(
      prismaStub.testCase.update.mock.calls.at(-1)![0].data,
    ).not.toHaveProperty("version");
    expect(prismaStub.testCaseVersion.create).toHaveBeenCalledTimes(1);

    // 刷新：步骤变了 → version 加一并落第 2 版（快照是更新后的行，来源 team）
    const next = { ...input, stepsJson: '[{"kind":"goto","url":"/v2"}]' };
    prismaStub.testCase.update.mockResolvedValue({
      ...cached,
      stepsJson: next.stepsJson,
      version: 2,
    });
    await UitestRepo.upsertCentralCache(UID, 7, next);
    expect(prismaStub.testCase.update).toHaveBeenLastCalledWith({
      where: { id: 42 },
      data: expect.objectContaining({ version: { increment: 1 } }),
    });
    expect(prismaStub.testCaseVersion.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({
        version: 2,
        source: "team",
        stepsJson: next.stepsJson,
      }),
    });
  });

  it("deleteCase：只读行被拒时版本行不动（R69 拦截先于级联删除）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue({
      id: 1,
      centralId: "ct-1",
    });
    await expect(UitestRepo.deleteCase(1, UID)).rejects.toThrow(
      "已发布用例请在团队区编辑",
    );
    expect(prismaStub.testCaseVersion.deleteMany).not.toHaveBeenCalled();
  });
});

/** 版本历史读取与回滚（DR 批3 Task 5，DR61/DR63/DR64）：listCaseVersions 先
 *  验用例归属（别人的用例回 null、不查版本表），getCaseVersion 的归属在
 *  where 里（caseId + version + userId 三键），rollbackCase 把某一版的六个
 *  内容字段经 updateCase 写回——R69 只读强制、乐观锁、落一版来源 rollback
 *  都在 updateCase 里（转调面用 spyOn 替身钉实参；回滚落版本行的语义即
 *  「版本记录」describe 里 updateCase 的版本用例）。 */
describe("版本历史读取与回滚（DR 批3 Task 5）", () => {
  /** 用例 1 的归属人（本组不沿用文件级的 UID=3——caseId / userId 两个
   *  数字分得开，实参里的归属键钉得住） */
  const OWNER = 7;

  /** testCaseVersion 的一行（全列——DR64 完整快照；tagsJson 是可空列，
   *  建用例的写径落 null，照库里的样子造） */
  function makeVersionRow(
    overrides: Partial<TestCaseVersionRow> = {},
  ): TestCaseVersionRow {
    return {
      id: 101,
      userId: OWNER,
      caseId: 1,
      version: 1,
      source: "human",
      name: "登录冒烟",
      baseUrl: "https://example.com",
      description: null,
      tagsJson: null,
      stepsJson: '[{"kind":"goto","url":"/"}]',
      configJson: null,
      createdAt: new Date("2026-12-20T00:00:00.000Z"),
      ...overrides,
    };
  }

  beforeEach(() => {
    // 本组挂 mockResolvedValueOnce 队列——逐测还原实现，上一测的残留不
    // 跨测生效（顶层 clearAllMocks 只清调用记录）
    for (const fn of [
      prismaStub.testCase.findFirst,
      prismaStub.testCaseVersion.findMany,
      prismaStub.testCaseVersion.findFirst,
    ]) {
      fn.mockReset();
    }
  });

  it("listCaseVersions：不是本人的用例 → null，且不查版本表", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(null);

    await expect(UitestRepo.listCaseVersions(1, OWNER)).resolves.toBeNull();

    // 归属查询只取两列（id + centralId——getCaseOwnership 的形状）；别人的
    // 用例不碰版本表（版本行是别人的数据）
    expect(prismaStub.testCase.findFirst).toHaveBeenCalledWith({
      where: { id: 1, userId: OWNER },
      select: { id: true, centralId: true },
    });
    expect(prismaStub.testCaseVersion.findMany).not.toHaveBeenCalled();
  });

  it("listCaseVersions：本人的用例 → 按 version 升序取全部版本行（全列，含 stepsJson）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 1, centralId: null });
    const rows = [makeVersionRow(), makeVersionRow({ id: 102, version: 2 })];
    prismaStub.testCaseVersion.findMany.mockResolvedValue(rows);

    await expect(UitestRepo.listCaseVersions(1, OWNER)).resolves.toBe(rows);

    // 归属两键都在 where 里（userId 是版本行的列——建版本行时取自用例行）
    expect(prismaStub.testCaseVersion.findMany).toHaveBeenCalledWith({
      where: { caseId: 1, userId: 7 },
      orderBy: { version: "asc" },
    });
  });

  it("getCaseVersion：where 带 caseId / version / userId 三个键；查不到回 null", async () => {
    const row = makeVersionRow({ id: 102, version: 2 });
    prismaStub.testCaseVersion.findFirst
      .mockResolvedValueOnce(row)
      .mockResolvedValueOnce(null);

    await expect(UitestRepo.getCaseVersion(1, 2, OWNER)).resolves.toBe(row);
    await expect(UitestRepo.getCaseVersion(1, 9, OWNER)).resolves.toBeNull();

    expect(prismaStub.testCaseVersion.findFirst).toHaveBeenNthCalledWith(1, {
      where: { caseId: 1, version: 2, userId: OWNER },
    });
    // 归属在 where 里：别人的 userId 查不到（与版本不存在同报 null）
    expect(prismaStub.testCaseVersion.findFirst).toHaveBeenNthCalledWith(2, {
      where: { caseId: 1, version: 9, userId: OWNER },
    });
  });

  it("rollbackCase：转调 updateCase——六个内容字段取自版本行（可空列照原样写回）、来源 rollback、expectedUpdatedAt 透传；返回值就是 updateCase 的返回值", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 1, centralId: null });
    prismaStub.testCaseVersion.findFirst.mockResolvedValue(
      makeVersionRow({
        id: 102,
        version: 2,
        name: "第二版",
        description: "第二版的描述",
        configJson: '{"retryCount":1}',
      }),
    );
    const updated = makeCaseRow({
      id: 1,
      userId: OWNER,
      name: "第二版",
      version: 4,
    });
    const spy = vi.spyOn(UitestRepo, "updateCase").mockResolvedValue(updated);
    try {
      await expect(
        UitestRepo.rollbackCase(1, 2, OWNER, {
          expectedUpdatedAt: "2026-12-21T00:00:00.000Z",
        }),
      ).resolves.toBe(updated);
      // 只读强制（R69）、乐观锁、落一版来源 rollback 都在 updateCase 里
      // ——这里只钉转调的实参
      expect(spy).toHaveBeenCalledWith(
        1,
        OWNER,
        {
          name: "第二版",
          baseUrl: "https://example.com",
          description: "第二版的描述",
          tagsJson: null,
          stepsJson: '[{"kind":"goto","url":"/"}]',
          configJson: '{"retryCount":1}',
        },
        {
          versionSource: "rollback",
          expectedUpdatedAt: "2026-12-21T00:00:00.000Z",
        },
      );
    } finally {
      spy.mockRestore();
    }
    // 版本行按三键取（归属在 where 里），在转调之前
    expect(prismaStub.testCaseVersion.findFirst).toHaveBeenCalledWith({
      where: { caseId: 1, version: 2, userId: OWNER },
    });
  });

  it("rollbackCase：版本行不在 → 抛「版本不存在或已被清理」，不调 updateCase", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 1, centralId: null });
    prismaStub.testCaseVersion.findFirst.mockResolvedValue(null);
    const spy = vi.spyOn(UitestRepo, "updateCase");
    try {
      await expect(UitestRepo.rollbackCase(1, 9, OWNER)).rejects.toThrow(
        "版本不存在或已被清理",
      );
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it("rollbackCase：用例不是本人的 → 抛「用例不存在或无权访问」，不查版本表", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(null);

    await expect(UitestRepo.rollbackCase(99, 1, OWNER)).rejects.toThrow(
      "用例不存在或无权访问",
    );

    expect(prismaStub.testCaseVersion.findFirst).not.toHaveBeenCalled();
  });
});

describe("listAllRuns（DR 批2 Task 1，DR35/DR36/DR66）", () => {
  const from = new Date("2026-12-01T00:00:00.000Z");
  const to = new Date("2026-12-10T00:00:00.000Z");

  beforeEach(() => {
    // 本组各用例挂 mockImplementation 按调用次序回结果——逐测还原实现，
    // 上一测的队列不跨测生效（顶层 clearAllMocks 只清调用记录）
    prismaStub.$queryRawUnsafe.mockReset();
  });

  function stubQueries(results: unknown[]) {
    prismaStub.$queryRawUnsafe.mockImplementation(async () => results.shift());
  }

  it("无筛选：恒三条查询；行查询带 JOIN、归属两键、倒序分页；总数与计数各一条", async () => {
    stubQueries([
      [
        {
          id: 9,
          caseId: 4,
          status: "failed",
          caseName: "登录",
          folderId: null,
        },
      ],
      [{ total: 5n }],
      [
        { status: "failed", n: 2n },
        { status: "passed", n: 3n },
      ],
    ]);
    const page = await UitestRepo.listAllRuns(1, 7, { offset: 0, limit: 50 });
    const calls = prismaStub.$queryRawUnsafe.mock.calls.map(
      (c) => c as [string, ...unknown[]],
    );
    expect(calls).toHaveLength(3);
    const [rowsSql, ...rowsParams] = calls[0];
    expect(rowsSql).toContain("JOIN testCase c ON c.id = r.caseId");
    expect(rowsSql).toContain("WHERE c.userId = ? AND c.workspaceId = ?");
    expect(rowsSql).toContain("ORDER BY r.id DESC LIMIT ? OFFSET ?");
    expect(rowsSql).not.toContain("LIKE");
    // R-2 的两个不取的列都要钉：只钉 stepsSnapshotJson 时，有人把
    // sessionId 加回 SELECT 照样绿
    expect(rowsSql).not.toContain("stepsSnapshotJson");
    expect(rowsSql).not.toContain("sessionId");
    expect(rowsParams).toEqual([1, 7, 50, 0]);
    expect(calls[1][0]).toMatch(
      /^SELECT COUNT\(\*\) AS total FROM testRun r JOIN testCase c/,
    );
    expect(calls[1].slice(1)).toEqual([1, 7]);
    expect(calls[2][0]).toContain("GROUP BY r.status");
    expect(calls[2].slice(1)).toEqual([1, 7]);
    expect(page.total).toBe(5);
    expect(page.counts).toEqual({ passed: 3, failed: 2, error: 0, running: 0 });
    expect(page.rows[0]).toMatchObject({
      id: 9,
      caseName: "登录",
      folderId: null,
    });
  });

  it("全部筛选：七个过滤片段各出现一次，参数顺序固定；总数含状态筛选、计数查询不带状态", async () => {
    stubQueries([[], [{ total: 1n }], []]);
    await UitestRepo.listAllRuns(1, 7, {
      caseId: 12,
      status: "failed",
      triggerType: "schedule",
      failureCategory: "timeout",
      from,
      to,
      search: "登录",
      offset: 20,
      limit: 50,
    });
    const [rows, total, counts] = prismaStub.$queryRawUnsafe.mock
      .calls as Array<[string, ...unknown[]]>;
    for (const part of [
      "r.caseId = ?",
      "r.status = ?",
      "r.triggerType = ?",
      "r.failureCategory = ?",
      "r.startedAt >= ?",
      "r.startedAt < ?",
      "c.name LIKE ? ESCAPE",
    ]) {
      expect(rows[0], `缺 ${part}`).toContain(part);
    }
    expect(rows.slice(1)).toEqual([
      1,
      7,
      12,
      "failed",
      "schedule",
      "timeout",
      from,
      to,
      "%登录%",
      50,
      20,
    ]);
    // 总数含状态筛选（R-1 的另一半）：total 是当前状态格下的条数，分页靠
    // 它——若总数查询也换成不带状态的那组参数，分页总数就对不上状态格
    expect(total[0]).toContain("r.status = ?");
    expect(total.slice(1)).toEqual([
      1,
      7,
      12,
      "failed",
      "schedule",
      "timeout",
      from,
      to,
      "%登录%",
    ]);
    expect(counts[0]).not.toContain("r.status = ?");
    expect(counts.slice(1)).toEqual([
      1,
      7,
      12,
      "schedule",
      "timeout",
      from,
      to,
      "%登录%",
    ]);
  });

  it("搜索词转义：反斜杠、百分号、下划线按字面匹配；去首尾空格", async () => {
    stubQueries([[], [{ total: 0n }], []]);
    await UitestRepo.listAllRuns(1, 7, {
      search: " 50%_a\\b ",
      offset: 0,
      limit: 50,
    });
    const pattern = (prismaStub.$queryRawUnsafe.mock.calls[0] as unknown[]).at(
      -3,
    );
    expect(pattern).toBe("%50\\%\\_a\\\\b%");
  });

  it("搜索词只有空格：不产生 LIKE 片段", async () => {
    stubQueries([[], [{ total: 0n }], []]);
    await UitestRepo.listAllRuns(1, 7, { search: "   ", offset: 0, limit: 50 });
    expect(prismaStub.$queryRawUnsafe.mock.calls[0][0]).not.toContain("LIKE");
  });

  it("某种状态一条都没有：计数里它是 0", async () => {
    stubQueries([[], [{ total: 1n }], [{ status: "running", n: 1n }]]);
    const page = await UitestRepo.listAllRuns(1, 7, { offset: 0, limit: 50 });
    expect(page.counts).toEqual({ passed: 0, failed: 0, error: 0, running: 1 });
  });
});

describe("pruneRuns（DR 批2 Task 2，DR37）", () => {
  const NOW = new Date("2026-12-20T00:00:00.000Z");
  const CUTOFF = new Date("2026-11-20T00:00:00.000Z"); // 30 天前

  /** 归属选回（终审修复 F-M2）：删行前事务里按 { userId, workspaceId,
   *  id IN } 选回本人用例——缺省「批里的用例都是本人的」（实参里的 id 原样
   *  回），要模拟「候选里混进别人的运行」的用例自行覆盖返回值 */
  beforeEach(() => {
    prismaStub.testCase.findMany.mockImplementation(
      async (args: { where: { id: { in: number[] } } }) =>
        args.where.id.in.map((id) => ({ id })),
    );
  });

  /** 候选查询（$queryRawUnsafe）的返回：每条候选的 caseId = id × 10 */
  function candidates(...ids: number[]) {
    prismaStub.$queryRawUnsafe.mockResolvedValueOnce(
      ids.map((id) => ({ id, caseId: id * 10 })),
    );
  }

  /** 假的目录助手：listRunDirIds 回 dirIds；dirBytes 按目录名（= 运行 id）
   *  查 bytesOf，没给回 0（对应「这条运行没有目录」）；removeDir 把目录名
   *  记进 removed——仓储只在盘上确有该目录时才该调它 */
  function fakeArtifacts(dirIds: number[] = []) {
    const removed: number[] = [];
    const bytesOf = new Map<number, number>();
    const artifacts: RunArtifacts = {
      listRunDirIds: () => dirIds,
      dirBytes: (dir) => bytesOf.get(Number(path.basename(dir))) ?? 0,
      removeDir: (dir) => {
        removed.push(Number(path.basename(dir)));
      },
    };
    return { artifacts, removed, bytesOf };
  }

  it("预览：一条选择语句（JOIN、归属两键、排除运行中、按结束或开始时间取早于截止）；不开事务、不删行、不重算、不删目录", async () => {
    candidates(11, 12);
    const fake = fakeArtifacts([11, 12, 999]); // 999 是孤儿目录
    fake.bytesOf.set(11, 300).set(12, 400).set(999, 100);
    prismaStub.testRun.findMany.mockResolvedValue([{ id: 11 }, { id: 12 }]);
    const result = await UitestRepo.pruneRuns(1, 7, 30, true, {
      ...fake,
      now: NOW,
    });
    const [sql, ...params] = prismaStub.$queryRawUnsafe.mock.calls[0] as [
      string,
      ...unknown[],
    ];
    expect(sql).toContain("JOIN testCase c ON c.id = r.caseId");
    expect(sql).toContain("c.userId = ? AND c.workspaceId = ?");
    expect(sql).toContain("r.status <> 'running'");
    expect(sql).toContain("COALESCE(r.finishedAt, r.startedAt) < ?");
    expect(params).toEqual([1, 7, CUTOFF]);
    // 判孤儿（终审修复 F-M3）：恰一次、恰按批查「这些 id 里还有运行行的」，
    // 不带归属——目录是全机一份，别人的、运行中的运行行在就不是孤儿
    // （toStrictEqual：where 里多出 userId 之类的键会红）
    expect(prismaStub.testRun.findMany.mock.calls).toStrictEqual([
      [{ where: { id: { in: [11, 12, 999] } }, select: { id: true } }],
    ]);
    expect(result).toEqual({ count: 2, bytes: 800 }); // 两条候选的目录 700 + 孤儿目录 100
    expect(prismaStub.$transaction).not.toHaveBeenCalled();
    expect(prismaStub.$executeRawUnsafe).not.toHaveBeenCalled();
    expect(fake.removed).toEqual([]);
  });

  it("真删：一个事务里先删步骤结果再删运行行；事务后重算受影响用例；候选与孤儿的目录都删", async () => {
    candidates(11, 12);
    const fake = fakeArtifacts([11, 999]); // 12 没有目录
    fake.bytesOf.set(11, 300).set(999, 100);
    prismaStub.testRun.findMany.mockResolvedValue([{ id: 11 }, { id: 12 }]);
    const result = await UitestRepo.pruneRuns(1, 7, 30, false, {
      ...fake,
      now: NOW,
    });
    expect(prismaStub.$transaction).toHaveBeenCalledTimes(1);
    // 超时放宽到 30 秒（终审修复 F-M4）：不传就是 Prisma 交互式事务的默认
    // 5 秒，重用户第一次大清理在冷缓存 / 杀毒介入时会被锁在门外
    expect(prismaStub.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      timeout: 30_000,
    });
    // 归属谓词在 DELETE 自身（终审修复 F-M2）：事务里先按本次调用方的
    // userId + workspaceId 选回本批候选涉及的用例，两处 where 只放行所属
    // 用例在选回结果里的运行
    expect(prismaStub.testCase.findMany.mock.calls).toStrictEqual([
      [
        {
          where: { userId: 1, workspaceId: 7, id: { in: [110, 120] } },
          select: { id: true },
        },
      ],
    ]);
    expect(prismaStub.testStepResult.deleteMany).toHaveBeenCalledWith({
      where: { runId: { in: [11, 12] } },
    });
    expect(prismaStub.testRun.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: [11, 12] }, caseId: { in: [110, 120] } },
    });
    // 两处删行的先后也钉（标题说的次序，台账 P3-136 c）：上面两条只钉各自的
    // where，掉个个儿照样过
    expect(
      prismaStub.testStepResult.deleteMany.mock.invocationCallOrder.at(-1),
    ).toBeLessThan(
      prismaStub.testRun.deleteMany.mock.invocationCallOrder.at(-1)!,
    );
    // 事务删行先于重算最近结果（invocationCallOrder——deleteFolder 同款钉法）：
    // 先重算后删行时「最近运行」会指向随后被删掉的运行
    expect(
      prismaStub.testRun.deleteMany.mock.invocationCallOrder.at(-1),
    ).toBeLessThan(prismaStub.$executeRawUnsafe.mock.invocationCallOrder[0]!);
    // 重算最近结果：恰一次，实参是两条候选的用例 id（不是运行 id）
    const recompute = prismaStub.$executeRawUnsafe.mock.calls[0] as [
      string,
      ...unknown[],
    ];
    expect(prismaStub.$executeRawUnsafe).toHaveBeenCalledTimes(1);
    expect(recompute[0]).toContain(
      "lastRunId = (SELECT r.id FROM testRun r WHERE",
    );
    expect(recompute.slice(1)).toEqual([110, 120]);
    expect(fake.removed).toEqual([11, 999]);
    expect(result).toEqual({ count: 2, bytes: 400 });
  });

  it("归属谓词（终审修复 F-M2）：候选里混进别人的运行——它的运行行与步骤结果行删不到，不重算它的用例，它的目录也不删", async () => {
    candidates(11, 12);
    const fake = fakeArtifacts([11, 12, 999]);
    fake.bytesOf.set(11, 300).set(12, 400);
    prismaStub.testRun.findMany.mockResolvedValue([{ id: 11 }, { id: 12 }]);
    // 选回的本人用例只有 110：120 是别人的（或他空间的）——候选查询本不该
    // 给出它，这里模拟实参混进了别人的运行 12
    prismaStub.testCase.findMany.mockResolvedValueOnce([{ id: 110 }]);
    const result = await UitestRepo.pruneRuns(1, 7, 30, false, {
      ...fake,
      now: NOW,
    });
    expect(prismaStub.testCase.findMany).toHaveBeenCalledWith({
      where: { userId: 1, workspaceId: 7, id: { in: [110, 120] } },
      select: { id: true },
    });
    expect(prismaStub.testStepResult.deleteMany).toHaveBeenCalledWith({
      where: { runId: { in: [11] } },
    });
    expect(prismaStub.testRun.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: [11] }, caseId: { in: [110] } },
    });
    // 重算只算本人的用例；目录只删真正删了行的运行的（12 的目录还在）与孤儿的
    expect(prismaStub.$executeRawUnsafe.mock.calls[0].slice(1)).toEqual([110]);
    expect(fake.removed).toEqual([11, 999]);
    expect(result).toEqual({ count: 2, bytes: 700 });
  });

  it("归属谓词（终审修复 F-M2）：一批里没有本人的运行——这一批不发 DELETE、不重算，孤儿目录照删", async () => {
    candidates(11);
    const fake = fakeArtifacts([11, 999]);
    prismaStub.testRun.findMany.mockResolvedValue([{ id: 11 }]);
    prismaStub.testCase.findMany.mockResolvedValueOnce([]);
    await UitestRepo.pruneRuns(1, 7, 30, false, { ...fake, now: NOW });
    expect(prismaStub.$transaction).toHaveBeenCalledTimes(1);
    expect(prismaStub.testStepResult.deleteMany).not.toHaveBeenCalled();
    expect(prismaStub.testRun.deleteMany).not.toHaveBeenCalled();
    expect(prismaStub.$executeRawUnsafe).not.toHaveBeenCalled();
    expect(fake.removed).toEqual([999]);
  });

  it("目录列举失败（终审修复 F-M7）：包成「运行目录读取失败: …」抛出；预览与真删都到不了写库那一步，目录不动", async () => {
    candidates(11);
    const fake = fakeArtifacts([11]);
    const broken = {
      ...fake.artifacts,
      listRunDirIds: () => {
        throw new Error("EACCES: permission denied, scandir 'C:\\runs'");
      },
    };
    await expect(
      UitestRepo.pruneRuns(1, 7, 30, true, { artifacts: broken, now: NOW }),
    ).rejects.toThrow(
      "运行目录读取失败: EACCES: permission denied, scandir 'C:\\runs'",
    );
    candidates(11);
    await expect(
      UitestRepo.pruneRuns(1, 7, 30, false, { artifacts: broken, now: NOW }),
    ).rejects.toThrow("运行目录读取失败: EACCES");
    expect(prismaStub.$transaction).not.toHaveBeenCalled();
    expect(prismaStub.$executeRawUnsafe).not.toHaveBeenCalled();
    expect(fake.removed).toEqual([]);
  });

  it("真删时第二次列举失败（终审修复 F-M7）：事务尚未开、目录未删", async () => {
    candidates(11);
    const fake = fakeArtifacts([11]);
    prismaStub.testRun.findMany.mockResolvedValue([{ id: 11 }]);
    const flaky = {
      ...fake.artifacts,
      listRunDirIds: vi
        .fn<() => number[]>()
        .mockReturnValueOnce([11])
        .mockImplementationOnce(() => {
          throw new Error("EBUSY: resource busy or locked, scandir 'C:\\runs'");
        }),
    };
    await expect(
      UitestRepo.pruneRuns(1, 7, 30, false, { artifacts: flaky, now: NOW }),
    ).rejects.toThrow("运行目录读取失败: EBUSY");
    expect(prismaStub.$transaction).not.toHaveBeenCalled();
    expect(fake.removed).toEqual([]);
  });

  it("算字节失败（终审修复 F-M7）：同样包一层；库的错误不包、原文样上抛", async () => {
    candidates(11);
    const fake = fakeArtifacts([11]);
    prismaStub.testRun.findMany.mockResolvedValue([{ id: 11 }]);
    const noBytes = {
      ...fake.artifacts,
      dirBytes: () => {
        throw new Error("EPERM: operation not permitted");
      },
    };
    await expect(
      UitestRepo.pruneRuns(1, 7, 30, true, { artifacts: noBytes, now: NOW }),
    ).rejects.toThrow("运行目录读取失败: EPERM: operation not permitted");
    prismaStub.$queryRawUnsafe.mockRejectedValueOnce(
      new Error("database is locked"),
    );
    // 整条 message 相等（台账 P3-136 a）：toThrow(string) 是子串匹配——包成
    // 「运行目录读取失败: database is locked」也过，钉不住「不包」这半句
    await expect(
      UitestRepo.pruneRuns(1, 7, 30, true, { ...fake, now: NOW }),
    ).rejects.toMatchObject({ message: "database is locked" });
  });

  it("重算最近结果：实参是候选的用例 id，同一用例的多条候选只算一次", async () => {
    // 两条候选（运行 11、12）属于同一个用例 5——candidates 助手给不出同
    // caseId，这里直接给候选查询的返回
    prismaStub.$queryRawUnsafe.mockResolvedValueOnce([
      { id: 11, caseId: 5 },
      { id: 12, caseId: 5 },
    ]);
    await UitestRepo.pruneRuns(1, 7, 30, false, {
      artifacts: fakeArtifacts().artifacts,
      now: NOW,
    });
    expect(prismaStub.$executeRawUnsafe).toHaveBeenCalledTimes(1);
    expect(prismaStub.$executeRawUnsafe.mock.calls[0].slice(1)).toEqual([5]);
  });

  it("超过 500 个：判孤儿与删行都分两批（500 + 余数）；重算最近结果同样两批、实参是用例 id", async () => {
    const ids = Array.from({ length: 601 }, (_, i) => i + 1);
    candidates(...ids);
    const fake = fakeArtifacts(ids);
    prismaStub.testRun.findMany.mockResolvedValue([{ id: 1 }]); // 只有 1 号目录还有运行行
    await UitestRepo.pruneRuns(1, 7, 30, false, { ...fake, now: NOW });
    expect(prismaStub.testRun.findMany).toHaveBeenCalledTimes(2);
    expect(
      prismaStub.testRun.findMany.mock.calls[0][0].where.id.in,
    ).toHaveLength(500);
    expect(
      prismaStub.testRun.findMany.mock.calls[1][0].where.id.in,
    ).toHaveLength(101);
    expect(prismaStub.testStepResult.deleteMany).toHaveBeenCalledTimes(2);
    expect(
      prismaStub.testStepResult.deleteMany.mock.calls[0][0].where.runId.in,
    ).toHaveLength(500);
    expect(
      prismaStub.testStepResult.deleteMany.mock.calls[1][0].where.runId.in,
    ).toHaveLength(101);
    expect(prismaStub.testRun.deleteMany).toHaveBeenCalledTimes(2);
    expect(
      prismaStub.testRun.deleteMany.mock.calls[0][0].where.id.in,
    ).toHaveLength(500);
    expect(
      prismaStub.testRun.deleteMany.mock.calls[1][0].where.id.in,
    ).toHaveLength(101);
    // 601 个候选分属 601 个用例（candidates 助手：caseId = id × 10）——重算
    // 的 IN 列表同样按 500 分批，两批的实参依次是前 500 个与余下 101 个
    const recompute = prismaStub.$executeRawUnsafe.mock.calls as Array<
      [string, ...number[]]
    >;
    expect(recompute).toHaveLength(2);
    expect(recompute[0].slice(1)).toEqual(
      ids.slice(0, 500).map((id) => id * 10),
    );
    expect(recompute[1].slice(1)).toEqual(ids.slice(500).map((id) => id * 10));
  });

  it("没有可删的：不开事务、不重算，返回全 0", async () => {
    candidates();
    const fake = fakeArtifacts();
    const result = await UitestRepo.pruneRuns(1, 7, 180, false, {
      ...fake,
      now: NOW,
    });
    expect(result).toEqual({ count: 0, bytes: 0 });
    expect(prismaStub.testRun.findMany).not.toHaveBeenCalled();
    expect(prismaStub.$transaction).not.toHaveBeenCalled();
    expect(prismaStub.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it("真删时没有候选、只有孤儿目录：不开事务、不重算，孤儿目录照删（预览报了的体积要真能释放）", async () => {
    candidates();
    const fake = fakeArtifacts([999]);
    fake.bytesOf.set(999, 100);
    prismaStub.testRun.findMany.mockResolvedValue([]);
    const result = await UitestRepo.pruneRuns(1, 7, 180, false, {
      ...fake,
      now: NOW,
    });
    expect(result).toEqual({ count: 0, bytes: 100 });
    expect(prismaStub.$transaction).not.toHaveBeenCalled();
    expect(prismaStub.$executeRawUnsafe).not.toHaveBeenCalled();
    expect(fake.removed).toEqual([999]);
  });

  it("一个目录删不掉：记 warn、其余照删、结果不变", async () => {
    candidates(11, 12);
    const fake = fakeArtifacts([11, 12]);
    fake.bytesOf.set(11, 300).set(12, 400);
    prismaStub.testRun.findMany.mockResolvedValue([{ id: 11 }, { id: 12 }]);
    const failing = {
      ...fake.artifacts,
      removeDir: (dir: string) => {
        if (dir.endsWith(`${path.sep}11`)) throw new Error("EBUSY");
        fake.removed.push(Number(path.basename(dir)));
      },
    };
    const result = await UitestRepo.pruneRuns(1, 7, 30, false, {
      artifacts: failing,
      now: NOW,
    });
    expect(result).toEqual({ count: 2, bytes: 700 });
    // warn 的实参也要钉：哪条运行的目录、因为什么（只数次数钉不住文案与载荷）
    expect(logMock.warn).toHaveBeenCalledTimes(1);
    expect(logMock.warn).toHaveBeenCalledWith("运行目录删除失败（忽略）", {
      runId: 11,
      cause: "EBUSY",
    });
    expect(fake.removed).toEqual([12]);
  });
});
