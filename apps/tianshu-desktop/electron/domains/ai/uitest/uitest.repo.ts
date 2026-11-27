/**
 * UI 测试（uitest）域仓储（v2 三表，spec §3）：用例 CRUD、运行时序
 * （createRun→recordStepResult→finishRun）、运行查询与启动清扫。
 * 纯 repo 无 IPC（通道在 T9 注册，automation.repo 先例的分壳位）；
 * prisma 单例直引，测试经 vi.mock commons/prisma-client stub。
 * 截图证据落数据根 uitest/ 子树（R9：不复用 artifact 表）——落盘根经
 * rootDir 参数注入（skill-installer skillsRoot 先例），缺省走
 * commons/paths appDataHome()；返回的相对路径恒正斜杠形状（落库与
 * 预览 IPC 的跨平台稳定口径）。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import prisma from "../../../commons/prisma-client";
import { appDataHome } from "../../../commons/paths";

export type TestCaseRow = NonNullable<
  Awaited<ReturnType<typeof prisma.testCase.findFirst>>
>;
export type TestRunRow = NonNullable<
  Awaited<ReturnType<typeof prisma.testRun.findFirst>>
>;
/** 运行行 slim 变体：omit 掉 stepsSnapshotJson 大列（列表徽标查询只需
 *  摘要列；快照详情展开另走 getRunWithSteps 全量） */
export type TestRunSlimRow = Omit<TestRunRow, "stepsSnapshotJson">;
export type TestStepResultRow = NonNullable<
  Awaited<ReturnType<typeof prisma.testStepResult.findFirst>>
>;

export default class UitestRepo {
  /** 用例列表：按用户+工作空间过滤，最近编辑在前 */
  static async listCases(
    userId: number,
    workspaceId: number,
  ): Promise<TestCaseRow[]> {
    return prisma.testCase.findMany({
      where: { userId, workspaceId },
      orderBy: { updatedAt: "desc" },
    });
  }

  /** 建用例：可选字段缺省归一 null（enabled/storageState 等走列默认） */
  static async createCase(input: {
    userId: number;
    workspaceId: number;
    name: string;
    description?: string;
    baseUrl?: string;
    stepsJson: string;
    tagsJson?: string;
  }): Promise<TestCaseRow> {
    return prisma.testCase.create({
      data: {
        userId: input.userId,
        workspaceId: input.workspaceId,
        name: input.name,
        description: input.description ?? null,
        baseUrl: input.baseUrl ?? null,
        stepsJson: input.stepsJson,
        tagsJson: input.tagsJson ?? null,
      },
    });
  }

  /** 改用例：归属校验后 patch 原样转发（未给出的键 Prisma 不更新） */
  static async updateCase(
    id: number,
    userId: number,
    patch: {
      name?: string;
      description?: string;
      baseUrl?: string;
      stepsJson?: string;
      tagsJson?: string;
      enabled?: boolean;
    },
  ): Promise<TestCaseRow> {
    const owned = await prisma.testCase.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!owned) {
      throw new Error(`uitest case ${id} not found`);
    }
    return prisma.testCase.update({ where: { id }, data: patch });
  }

  static async getCase(
    id: number,
    userId: number,
  ): Promise<TestCaseRow | null> {
    return prisma.testCase.findFirst({ where: { id, userId } });
  }

  /** 删用例：应用层级联清运行与步骤结果（automation.repo deleteTasks
   * 先例，SQLite 无外键）；非本人/不存在返回 0 不动库 */
  static async deleteCase(id: number, userId: number): Promise<number> {
    const owned = await prisma.testCase.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!owned) return 0;
    const runs = await prisma.testRun.findMany({
      where: { caseId: id },
      select: { id: true },
    });
    const runIds = runs.map((run) => run.id);
    await prisma.$transaction(async (tx) => {
      // 无 run 时跳过步骤结果删除（in 空数组本也无害，省一次往返）
      if (runIds.length > 0) {
        await tx.testStepResult.deleteMany({
          where: { runId: { in: runIds } },
        });
      }
      await tx.testRun.deleteMany({ where: { caseId: id } });
      await tx.testCase.deleteMany({ where: { id, userId } });
    });
    return 1;
  }

  /** 开跑：初态 running，步骤快照随 run 落库（自愈/审计依据）；sessionId
   * 可选（T8 裁定增补）——ai/heal 触发的会话溯源，replay 无会话缺省 null */
  static async createRun(input: {
    caseId: number;
    /** schedule 为二期定时回归（automation 挂接）新增触发来源（列本身
     *  String，无 DB 枚举约束） */
    triggerType: "replay" | "ai" | "heal" | "schedule";
    stepsSnapshotJson: string;
    sessionId?: number;
  }): Promise<{ id: number }> {
    return prisma.testRun.create({
      data: {
        caseId: input.caseId,
        triggerType: input.triggerType,
        stepsSnapshotJson: input.stepsSnapshotJson,
        ...(input.sessionId !== undefined
          ? { sessionId: input.sessionId }
          : {}),
        status: "running",
      },
      select: { id: true },
    });
  }

  /** 记步骤结果：可选字段缺省归一 null（列可空语义集中在此） */
  static async recordStepResult(
    runId: number,
    o: {
      stepIndex: number;
      stepKind: string;
      action?: string;
      status: string;
      detail?: string;
      durationMs: number;
      screenshotPath?: string;
    },
  ): Promise<void> {
    await prisma.testStepResult.create({
      data: {
        runId,
        stepIndex: o.stepIndex,
        stepKind: o.stepKind,
        action: o.action ?? null,
        status: o.status,
        detail: o.detail ?? null,
        durationMs: o.durationMs,
        screenshotPath: o.screenshotPath ?? null,
      },
    });
  }

  /** 收口：终态字段+finishedAt 落库，并同步用例 lastRunAt（spec §3 展示列
   * 语义——最近一次完成运行；heal 判定走 lastRunOfCase 不依赖此列） */
  static async finishRun(
    runId: number,
    o: {
      status: "passed" | "failed" | "error";
      passedSteps: number;
      failedSteps: number;
      totalSteps: number;
      durationMs: number;
      error?: string;
    },
  ): Promise<void> {
    const run = await prisma.testRun.update({
      where: { id: runId },
      data: {
        status: o.status,
        passedSteps: o.passedSteps,
        failedSteps: o.failedSteps,
        totalSteps: o.totalSteps,
        durationMs: o.durationMs,
        error: o.error ?? null,
        finishedAt: new Date(),
      },
      select: { caseId: true },
    });
    await prisma.testCase.update({
      where: { id: run.caseId },
      data: { lastRunAt: new Date() },
    });
  }

  /** 运行历史：自增 id 即时间序（startedAt 无并列歧义），最新在前；
   *  slim=true 经 findMany omit 剔除 stepsSnapshotJson 大列（缺省 false
   *  行为不变）。返回类型统一收窄到 slim 变体：全列行为是其超集，且现
   *  无调用方消费 listRuns 结果的 stepsSnapshotJson */
  static async listRuns(
    caseId: number,
    limit?: number,
    slim?: boolean,
  ): Promise<TestRunSlimRow[]> {
    return prisma.testRun.findMany({
      where: { caseId },
      orderBy: { id: "desc" },
      ...(limit !== undefined ? { take: limit } : {}),
      ...(slim === true ? { omit: { stepsSnapshotJson: true } } : {}),
    });
  }

  /** 运行详情：归属校验经 case（run 无 userId 列），非本人与不存在同报
   * null（不泄露存在性）；步骤按执行顺序回放 */
  static async getRunWithSteps(
    runId: number,
    userId: number,
  ): Promise<{ run: TestRunRow; steps: TestStepResultRow[] } | null> {
    const run = await prisma.testRun.findUnique({ where: { id: runId } });
    if (!run) return null;
    const owned = await prisma.testCase.findFirst({
      where: { id: run.caseId, userId },
      select: { id: true },
    });
    if (!owned) return null;
    const steps = await prisma.testStepResult.findMany({
      where: { runId },
      orderBy: [{ stepIndex: "asc" }, { id: "asc" }],
    });
    return { run, steps };
  }

  /** 用例最近一次 run（R10 heal 判定：更新保存时最近 run failed → heal） */
  static async lastRunOfCase(caseId: number): Promise<TestRunRow | null> {
    return prisma.testRun.findFirst({
      where: { caseId },
      orderBy: { id: "desc" },
    });
  }

  /** 启动清扫（R12）：应用中断遗留的 running run 批量标 error（T9 装配
   * 时调用）；返回受影响行数 */
  static async markOrphanRunsError(): Promise<number> {
    const result = await prisma.testRun.updateMany({
      where: { status: "running" },
      data: { status: "error", error: "应用中断" },
    });
    return result.count;
  }

  /** 失败步/screenshot 步产物：写 <root>/uitest/runs/<runId>/step-<n>.png，
   * 返回相对路径（正斜杠）供 testStepResult.screenshotPath 落库 */
  static async saveStepScreenshot(
    runId: number,
    stepIndex: number,
    data: Buffer,
    rootDir?: string,
  ): Promise<string> {
    const rel = `uitest/runs/${runId}/step-${stepIndex}.png`;
    UitestRepo.writeShot(
      path.join(rootDir ?? appDataHome(), "uitest", "runs", String(runId)),
      `step-${stepIndex}.png`,
      data,
    );
    return rel;
  }

  /** 会话草稿域截图（T8 截图工具，preflight 裁定：run 尚不存在时落
   * session 子树）：写 <root>/uitest/session/<sessionId>/shot-<ts>.png */
  static async saveSessionScreenshot(
    sessionId: number,
    data: Buffer,
    rootDir?: string,
  ): Promise<string> {
    const fileName = `shot-${Date.now()}.png`;
    UitestRepo.writeShot(
      path.join(
        rootDir ?? appDataHome(),
        "uitest",
        "session",
        String(sessionId),
      ),
      fileName,
      data,
    );
    return `uitest/session/${sessionId}/${fileName}`;
  }

  /** 落盘共享：目录递归建（首截图自动造 runs/session 子树）+ 写 buffer */
  private static writeShot(dir: string, fileName: string, data: Buffer): void {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, fileName), data);
  }
}
