import { Injectable } from '@nestjs/common';
import { FLAKE_WINDOW, flakeSummaryOf, type FlakeSummary } from '@tianshu/core';
import { PrismaService } from 'src/commons/database/prisma.service';
import { REMOVED_MEMBER_NAME, fetchDisplayNameMap } from './member-display';
import { TeamMemberService } from './team-member.service';

/** 触发类型（R97：manual=caseRun 手动单跑 / schedule=automation 批成员） */
export type RunTriggerType = 'manual' | 'schedule';

/** run 台账状态机：running 仅执行窗口在续，终态三值由 finishRun 落 */
export type RunStatus = 'running' | 'passed' | 'failed' | 'error';

/** finishRun 允许写入的终态（running 不能经 finishRun 写——由 createRun 落） */
export type RunFinishStatus = Exclude<RunStatus, 'running'>;

/** 步骤级结果状态（照桌面 testStepResult 语义；error=基建/宿主设施类错误） */
export type StepStatus = 'passed' | 'failed' | 'error' | 'skipped';

/** run 摘要（列表/详情公共形状）：triggeredBy 为 displayName（经
 *  TeamMember 表批量取回，硬删兜底 REMOVED_MEMBER_NAME） */
export interface RunSummary {
  id: string;
  centralCaseId: string;
  triggerType: RunTriggerType;
  status: RunStatus;
  stepTotal: number;
  stepPassed: number;
  stepFailed: number;
  triggeredBy: string;
  automationRunId?: number | null;
  startedAt: Date;
  finishedAt?: Date | null;
  errorText?: string | null;
}

/** appendStep 步骤结果入参（步骤结果字段，无 id/runId——runId 由路径给） */
export interface TestStepResultInput {
  stepIndex: number;
  stepTitle: string;
  status: StepStatus;
  errorClass?: string | null;
  errorText?: string | null;
  screenshotRelPath?: string | null;
  diffImageRelPath?: string | null;
  durationMs?: number | null;
}

/** 步骤结果行（getRun 聚合返回面，含 id/runId 全列） */
export interface TestStepResultRow {
  id: string;
  runId: string;
  stepIndex: number;
  stepTitle: string;
  status: StepStatus;
  errorClass: string | null;
  errorText: string | null;
  screenshotRelPath: string | null;
  diffImageRelPath: string | null;
  durationMs: number | null;
}

/**
 * run 台账读写薄层（四期三线 server 执行 spec 2026-11-29，Task 1 纯数据
 * 层——队列/执行语义归 T2，通道/权限归 T3）。只收 server run（R88——桌面
 * 本地台账不动）；TestRun 行由执行器在浏览器锁获取后才落（R97——排队不
 * 进台账，防僵尸 running 行）；failStaleRunning 供启动扫行（照桌面
 * automation recoverInterruptedRuns 语义，Review Focus 3 数据面——进程
 * 重启遗留的 running 行置 error）。无外键（relationMode=prisma），中心
 * 用例删除不级联台账（历史留痕）；displayName 批量取回防 N+1（member-
 * display 单源）。
 */
@Injectable()
export class UitestRunRepository {
  constructor(
    private readonly prisma: PrismaService,
    // 一线成员服务注入（与二线/四线域服务同构装配面；台账读面 displayName
    // 走 member-display 单源，本参数为通道层后续审计装配预留）
    private readonly teamMembers: TeamMemberService,
  ) {}

  /** 落 run 起始行（status=running、计数 0）：执行器锁获取后调用（R97），
   *  automationRunId 仅 schedule 批成员携带。 */
  async createRun(input: {
    centralCaseId: string;
    triggerType: RunTriggerType;
    stepsSnapshotJson: string;
    triggeredByMemberId: string;
    automationRunId?: number;
  }): Promise<{ id: string }> {
    const row = await this.prisma.testRun.create({
      data: {
        centralCaseId: input.centralCaseId,
        triggerType: input.triggerType,
        status: 'running',
        stepsSnapshotJson: input.stepsSnapshotJson,
        triggeredByMemberId: input.triggeredByMemberId,
        automationRunId: input.automationRunId ?? null,
      },
    });
    return { id: row.id };
  }

  /** 落终态（passed/failed/error）+ 计数 + finishedAt：执行核收尾一次性写。
   *  前置状态守卫（T1 评审 minor 收口，T2 派工携带）：仅 running 行可收尾
   *  （updateMany where 带卫条件——竞态安全）——已终态行的重复 finishRun
   *  no-op（first finish wins，防中断清理路径与正常收尾竞态覆写终态）。 */
  async finishRun(
    id: string,
    result: {
      status: RunFinishStatus;
      stepTotal: number;
      stepPassed: number;
      stepFailed: number;
      errorText?: string;
    },
  ): Promise<void> {
    await this.prisma.testRun.updateMany({
      where: { id, status: 'running' },
      data: {
        status: result.status,
        stepTotal: result.stepTotal,
        stepPassed: result.stepPassed,
        stepFailed: result.stepFailed,
        errorText: result.errorText ?? null,
        finishedAt: new Date(),
      },
    });
  }

  /** 追加步骤结果行（append-only 逐步落，runId 直挂）。 */
  async appendStep(runId: string, step: TestStepResultInput): Promise<void> {
    await this.prisma.testStepResult.create({
      data: {
        runId,
        stepIndex: step.stepIndex,
        stepTitle: step.stepTitle,
        status: step.status,
        errorClass: step.errorClass ?? null,
        errorText: step.errorText ?? null,
        screenshotRelPath: step.screenshotRelPath ?? null,
        diffImageRelPath: step.diffImageRelPath ?? null,
        durationMs: step.durationMs ?? null,
      },
    });
  }

  /** run 列表（倒序 startedAt，复合索引即序）：centralCaseId 缺省=全员
   *  run 面（runList 全员可读 R95）；limit 缺省 50；displayName 批量取回
   *  一次 where id in 防 N+1。 */
  async listRuns(centralCaseId?: string, limit = 50): Promise<RunSummary[]> {
    const rows = await this.prisma.testRun.findMany({
      where: centralCaseId ? { centralCaseId } : undefined,
      orderBy: { startedAt: 'desc' },
      take: limit,
    });
    const names = await fetchDisplayNameMap(
      this.prisma,
      rows.map((r) => r.triggeredByMemberId),
    );
    return rows.map((row) => this.toSummary(row, names));
  }

  /** run 详情聚合：摘要 + 执行时步骤快照 + 步骤结果行（stepIndex 升序，
   *  同锚 id 次锚——裁定 9）；未知 id → null（通道层映射 404）。 */
  async getRun(
    id: string,
  ): Promise<
    | (RunSummary & { stepsSnapshotJson: string; steps: TestStepResultRow[] })
    | null
  > {
    const row = await this.prisma.testRun.findUnique({ where: { id } });
    if (!row) return null;
    const steps = await this.prisma.testStepResult.findMany({
      where: { runId: id },
      // 次锚 id asc（裁定 9 顺手收，工程版批 6）：主锚 stepIndex 同值时序
      // 稳定（append-only 双写/重试路径可落同锚行——uuid 词法序钉死）
      orderBy: [{ stepIndex: 'asc' }, { id: 'asc' }],
    });
    const names = await fetchDisplayNameMap(this.prisma, [
      row.triggeredByMemberId,
    ]);
    return {
      ...this.toSummary(row, names),
      stepsSnapshotJson: row.stepsSnapshotJson,
      steps: steps.map((step) => this.toStepRow(step)),
    };
  }

  /** 启动扫行（Review Focus 3 数据面）：running 残行整批置 error+reason
   *  +finishedAt（updateMany where status=running——passed/failed/error
   *  终态不动）；返回扫中行数（照桌面回收中断运行记录口径，观测面）。 */
  async failStaleRunning(reason: string): Promise<number> {
    const claimed = await this.prisma.testRun.updateMany({
      where: { status: 'running' },
      data: { status: 'error', errorText: reason, finishedAt: new Date() },
    });
    return claimed.count;
  }

  /** automationRun.taskId 反查（四期五线通知关注 spec 2026-11-30 T2）：
   *  schedule 批成员的 TestRun 只挂 automationRunId（R97——run 级关联），
   *  通知载荷/受众的 scheduleTaskId（R101 schedule 粒度关注匹配键，关注行
   *  targetId=automationTask.id 字符串化）经本反查还原；PK 精确点查，
   *  null=行已删/试运行 taskId 缺（关注匹配自然落空）。executor 通知挂点
   *  消费（runOnce 成功/捕获两终态）。 */
  async findScheduleTaskId(automationRunId: number): Promise<number | null> {
    const row = await this.prisma.automationRun.findUnique({
      where: { id: automationRunId },
      select: { taskId: true },
    });
    return row?.taskId ?? null;
  }

  /** 用例抖动聚合（工程版批 6 EN15——桌面 uitest.repo flakeSummaries 同构）：
   *  近 FLAKE_WINDOW 次终态 per-case take 精准（centralCaseId 键控 string，
   *  桌面为本地 caseId number；server 单团队全员可读无归属过滤面，故无
   *  桌面 _userId 契约占位参）；running 整行排除、error 占窗位不进分子
   *  分母（flakeSummaryOf 内滤）。请求键全量落 Map——零行 id 亦有零值项
   *  （桌面 forEach set 同构），中心行存在性剔除在通道层。 */
  async flakeSummaries(
    centralCaseIds: string[],
  ): Promise<Map<string, FlakeSummary>> {
    const rows = await Promise.all(
      centralCaseIds.map((centralCaseId) =>
        this.prisma.testRun.findMany({
          where: { centralCaseId, status: { not: 'running' } },
          orderBy: { startedAt: 'desc' },
          take: FLAKE_WINDOW,
          select: { status: true },
        }),
      ),
    );
    const map = new Map<string, FlakeSummary>();
    centralCaseIds.forEach((centralCaseId, i) => {
      map.set(centralCaseId, flakeSummaryOf(rows[i].map((row) => row.status)));
    });
    return map;
  }

  /** 行 → 摘要视图（displayName 硬删兜底 REMOVED_MEMBER_NAME） */
  private toSummary(
    row: {
      id: string;
      centralCaseId: string;
      triggerType: string;
      status: string;
      stepTotal: number;
      stepPassed: number;
      stepFailed: number;
      triggeredByMemberId: string;
      automationRunId: number | null;
      startedAt: Date;
      finishedAt: Date | null;
      errorText: string | null;
    },
    names: Map<string, string>,
  ): RunSummary {
    return {
      id: row.id,
      centralCaseId: row.centralCaseId,
      triggerType: row.triggerType as RunTriggerType,
      status: row.status as RunStatus,
      stepTotal: row.stepTotal,
      stepPassed: row.stepPassed,
      stepFailed: row.stepFailed,
      triggeredBy: names.get(row.triggeredByMemberId) ?? REMOVED_MEMBER_NAME,
      automationRunId: row.automationRunId,
      startedAt: row.startedAt,
      finishedAt: row.finishedAt,
      errorText: row.errorText,
    };
  }

  /** 步骤行 → 读面行（状态串按 StepStatus 白名单语义透传） */
  private toStepRow(row: {
    id: string;
    runId: string;
    stepIndex: number;
    stepTitle: string;
    status: string;
    errorClass: string | null;
    errorText: string | null;
    screenshotRelPath: string | null;
    diffImageRelPath: string | null;
    durationMs: number | null;
  }): TestStepResultRow {
    return {
      id: row.id,
      runId: row.runId,
      stepIndex: row.stepIndex,
      stepTitle: row.stepTitle,
      status: row.status as StepStatus,
      errorClass: row.errorClass,
      errorText: row.errorText,
      screenshotRelPath: row.screenshotRelPath,
      diffImageRelPath: row.diffImageRelPath,
      durationMs: row.durationMs,
    };
  }
}
