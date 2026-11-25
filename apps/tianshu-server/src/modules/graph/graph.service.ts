import { Injectable, Logger } from '@nestjs/common';
import type { GraphInputValue } from '@tianshu/core';
import { resumeGraphJsonOf } from '@tianshu/core';
import { QueryResult } from 'src/commons/query/query-result';
import { COMPANION_USER_ID } from 'src/commons/config/tianshu-config.entity';
import { PrismaService } from 'src/commons/database/prisma.service';
import { executeGraphRun } from 'src/core/graph/graph-executor';
import { graphTestInflight } from 'src/core/graph/graph-inflight';
import { inflight } from 'src/modules/automation/automation-inflight';
import { GraphRepository, type GraphRecord } from './graph.repository';

/** 消耗调度相位的 run 起源族（mirror desktop，review NF-9 门控）：
 * schedule/catchUp/retry 起因的挂起相位未消费、决议恢复后应推进；
 * manual/event（runNow 试跑/taskFinished 链式）不消耗调度相位
 * （runner advanceTask 明文不变量），恢复不得借道 triggerType:'retry'
 * 推进（once 静默 expired） */
const SCHEDULE_CONSUMING_TRIGGERS = new Set(['schedule', 'catchUp', 'retry']);
import type { GraphQueryDto } from './dto/graph-query.dto';
import type { GraphSaveDto } from './dto/graph-save.dto';
import type { GraphRunDto } from './dto/graph-run.dto';

/**
 * 编排图服务（userId 伴生写死 1，见 COMPANION_USER_ID 头注释）。
 * CRUD 薄转 GA-T3 仓储；run/runAbort 为 mirror graph.repo runTest/
 * cancelTestRun 的无头等价（GA-T4 executor 链 + graphTestInflight 互斥），
 * run 202 受理即返回 {runId}——执行流经 graph.run.updated 事件回传。
 */
@Injectable()
export class GraphService {
  private readonly logger = new Logger(GraphService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: GraphRepository,
  ) {}

  /** 图列表（查询下推批：keyword contains + DB 分页下推 repo pageGraphs，
   *  session/query 同款；keyword trim 后空串不过滤） */
  async query(dto: GraphQueryDto): Promise<QueryResult<GraphRecord>> {
    const keyword = dto.keyword?.trim();
    return await this.repository.pageGraphs(COMPANION_USER_ID, {
      ...(keyword ? { keyword } : {}),
      page: dto.page,
      pageSize: dto.pageSize,
    });
  }

  /** 全量 upsert：带 id 更新（version 乐观锁），否则创建 */
  async save(dto: GraphSaveDto): Promise<GraphRecord> {
    if (dto.id != null) {
      if (dto.version == null) {
        // version 缺席会使 updateMany 乐观锁条件退化为无条件——显式拦截
        throw new Error('VERSION_REQUIRED');
      }
      return await this.repository.updateGraph(
        dto.id,
        {
          name: dto.name,
          description: dto.description,
          graphJson: dto.graphJson,
          version: dto.version,
          ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
        },
        COMPANION_USER_ID,
      );
    }
    return await this.repository.createGraph(
      {
        name: dto.name,
        description: dto.description,
        graphJson: dto.graphJson,
        ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
      },
      COMPANION_USER_ID,
    );
  }

  /** 启停（orchestration 路由化批 2026-11-10）：控制端 toggle 通道的
   * 远端等价——无乐观锁轻量 update（repo toggleGraph），成功后仓储发
   * graph.changed */
  async toggle(id: number, enabled: boolean): Promise<GraphRecord> {
    return await this.repository.toggleGraph(id, enabled, COMPANION_USER_ID);
  }

  async delete(id: number): Promise<void> {
    await this.repository.deleteGraph(id, COMPANION_USER_ID);
  }

  /**
   * 试运行（mirror runTest 语义：无任务上下文、互斥 GRAPH_ALREADY_RUNNING、
   * fire-and-forget）。202 受理即返回 {runId}：executor createRun 后即回调
   * onRunId（运行首 await 前），控制端以此关联 graph.run.updated 事件流；
   * createRun 前的意外失败（库不可用等）经同一 promise 拒绝回传。
   */
  async run(dto: GraphRunDto): Promise<{ runId: number }> {
    const graph = await this.prisma.graphDefinition.findFirst({
      where: { id: dto.graphId, userId: COMPANION_USER_ID },
    });
    if (!graph) {
      throw new Error('GRAPH_NOT_FOUND');
    }
    const workspace = await this.resolveWorkspace(dto.workspaceId);
    if (graphTestInflight.has(graph.id)) {
      throw new Error('GRAPH_ALREADY_RUNNING');
    }
    const abort = new AbortController();
    graphTestInflight.set(graph.id, abort);
    let resolveRunId!: (runId: number) => void;
    let rejectRunId!: (reason: unknown) => void;
    const runIdPromise = new Promise<number>((resolve, reject) => {
      resolveRunId = resolve;
      rejectRunId = reject;
    });
    const launched = executeGraphRun({
      graph,
      task: null,
      // GraphRunDto.inputs 为 Record<string, unknown>（HTTP 侧不深校验，
      // wire JSON 值域天然 JSON 值）——executor 消费面 GraphInputValue 直通
      inputs: (dto.inputs ?? {}) as Record<string, GraphInputValue>,
      triggerType: 'manual',
      attempt: 1,
      abort: abort.signal,
      workspace: { id: workspace.id, directoryPath: workspace.directoryPath },
      onRunId: resolveRunId,
    });
    // GA-T6 审查修：单链收口（mirror launchTestRun 同款形态）——catch 落
    // 终点后 finally 恒清 inflight，链上派生 promise 恒有 handler（launched
    // 仅在 createRun 前失败时拒绝，运行期异常 executor 内部已吞掉落库）；
    // 分叉三链会让无 handler 的分支在拒绝时触发 unhandledRejection——
    // Node 15+ 默认进程崩溃，无人值守端把一次 DB 抖动放大为整机重启
    void launched
      .catch((e): 'failed' => {
        // 桥拒绝回传（await runIdPromise → HTTP 统一包装回给控制端）
        rejectRunId(e);
        this.logger.error(`图试运行失败 ${graph.id} ${String(e)}`);
        return 'failed';
      })
      .finally(() => {
        graphTestInflight.delete(graph.id);
      });
    return { runId: await runIdPromise };
  }

  /**
   * 中止试运行（mirror cancelTestRun 语义；入参按 spec §4.1 为 runId——
   * run 行反查 graphId 归属后经 inflight 注册表 abort，reason=
   * USER_CANCELLED 供 executor 归一 user_aborted/aborted 投影）
   */
  async abortRun(runId: number): Promise<{ aborted: boolean }> {
    const run = await this.prisma.automationRun.findUnique({
      where: { id: runId },
    });
    if (!run?.graphId) {
      throw new Error('GRAPH_NOT_FOUND');
    }
    const graph = await this.prisma.graphDefinition.findFirst({
      where: { id: run.graphId, userId: COMPANION_USER_ID },
    });
    if (!graph) {
      throw new Error('GRAPH_NOT_FOUND');
    }
    const abort = graphTestInflight.get(graph.id);
    if (!abort) {
      throw new Error('GRAPH_NOT_RUNNING');
    }
    abort.abort(new Error('USER_CANCELLED'));
    return { aborted: true };
  }

  /**
   * 失败 run 断点续跑（A1 批 Task 3，mirror desktop resumeRun 通道）：原
   * run 行校验（归属图/失败终态/工作空间可解析）后按 graphJsonSnapshot
   * 覆盖发射重入——core resume 分流按 checkpoint 探测二择：saver 在座自
   * 断点重入（断点前节点不重执行、trace 继承），saverUnavailable 降级态
   * 退化全新执行 attempt+1（不误报断点）；attempt/triggerType 由 core
   * 权威派生（新 run 行 attempt=原行+1、triggerType=retry）。202 受理即
   * 返回新 {runId}（mirror run 的 onRunId 桥），执行流经
   * graph.run.updated 事件回传；单链收口（GA-T6 审查修同款——catch 落
   * 终点后 finally 恒清 inflight，拒绝恒有 handler）。
   * 挂起恢复（A1 批 Task 4，mirror）：原 run 为 interrupted 时
   * resumePayload（审批决议 true/false）必带——core 以 Command({resume})
   * 重入同 thread；缺决议/失败 run 带决议均拒绝。挂起原行挂任务时反解
   * 任务行传入（review NF-1 闭环：恢复 run 收尾推进调度相位一次）
   */
  async resumeRun(
    runId: number,
    resumePayload?: boolean,
  ): Promise<{ runId: number }> {
    // 通道层类型硬化（mirror desktop NF-4；HTTP 面已由 DTO @IsBoolean 400，
    // 此处兜非 HTTP 调用方——缺席 = T3 失败续跑语义，合法）
    if (resumePayload !== undefined && typeof resumePayload !== 'boolean') {
      throw new Error('RUN_DECISION_INVALID');
    }
    const run = await this.prisma.automationRun.findUnique({
      where: { id: runId },
    });
    if (!run?.graphId) {
      throw new Error('RUN_NOT_FOUND');
    }
    const graph = await this.prisma.graphDefinition.findFirst({
      where: { id: run.graphId, userId: COMPANION_USER_ID },
    });
    if (!graph) {
      throw new Error('GRAPH_NOT_FOUND');
    }
    if (run.status !== 'failed' && run.status !== 'interrupted') {
      throw new Error('RUN_NOT_RESUMABLE');
    }
    if (run.status === 'interrupted' && resumePayload === undefined) {
      throw new Error('RUN_DECISION_REQUIRED');
    }
    if (run.status === 'failed' && resumePayload !== undefined) {
      throw new Error('RUN_NOT_INTERRUPTED');
    }
    if (run.workspaceId == null) {
      throw new Error('RUN_NOT_RESUMABLE');
    }
    const workspace = await this.prisma.workspace.findFirst({
      where: { id: run.workspaceId, userId: COMPANION_USER_ID },
    });
    if (!workspace) {
      throw new Error('WORKSPACE_NOT_FOUND');
    }
    if (graphTestInflight.has(graph.id)) {
      throw new Error('GRAPH_ALREADY_RUNNING');
    }
    // 挂起恢复推进闭环（mirror desktop，review NF-1 后半 + NF-9 门控）：
    // interrupted 原行反解任务行传入——恢复 run 收尾经
    // advanceTaskAfterRun→advanceTask 推进调度相位（lastRunAt/nextRunAt
    // 前进，挂起环解除；新 run 行并落 taskId 归属）。门控三面：① failed
    // 续跑（T3）相位已在原失败收尾消费——维持 task:null 不双计；② NF-9
    // 原行起源限调度族（schedule/catchUp/retry）——manual（runNow 试跑）/
    // event（链式触发）起源本就不消耗调度相位（advanceTask 明文不变量），
    // 恢复 run 恒以 triggerType:'retry' 发射，放行会借道推进（once 任务被
    // 静默 expired）；retry 起源虽可溯至 manual 根（重试扫描不滤起源），
    // 但同起源 run 正常完成即推进（既有语义按 run 自身 triggerType），
    // 恢复与不挂起孪生行为一致，不做链回溯；③ 任务行缺席回落试运行语义
    const task =
      run.status === 'interrupted' &&
      run.taskId != null &&
      SCHEDULE_CONSUMING_TRIGGERS.has(run.triggerType)
        ? await this.prisma.automationTask.findFirst({
            where: { id: run.taskId, userId: COMPANION_USER_ID },
          })
        : null;
    // 任务在途互斥（review NF-10）：任务 run 在途（调度/retry/runNow）时
    // 恢复同任务旧挂起 run = 同任务双 run 并发——与 runNow 的
    // TASK_ALREADY_RUNNING 互斥同判，亦避免发射侧占位覆盖在途控制器；
    // 位于图互斥占位之前，拒绝路径不泄漏 graphTestInflight
    if (task && inflight.has(task.id)) {
      throw new Error('TASK_ALREADY_RUNNING');
    }
    // 任务 inflight 占位（review NF-10）：恢复 run 收尾链（run 行翻终态 →
    // advanceTask 推相位）两次提交非原子——run 行一翻 success 调度冻结即
    // 解除，窗口内 tick 读「success + 相位未推进 + 不在任务 inflight」判
    // execute 重复拉起全图（正常调度 run 免疫：任务 inflight 贯穿其收尾
    // 链）。同一 AbortController 双注册（runNow 互斥与 stop abort 联动
    // 同权）；清理在 .finally（executeGraphRun settle 后收尾链已全部
    // 提交），与 scheduler launch 生命周期同构——无泄漏面
    const abort = new AbortController();
    graphTestInflight.set(graph.id, abort);
    if (task) {
      inflight.set(task.id, abort);
    }
    let resolveRunId!: (runId: number) => void;
    let rejectRunId!: (reason: unknown) => void;
    const newRunIdPromise = new Promise<number>((resolve, reject) => {
      resolveRunId = resolve;
      rejectRunId = reject;
    });
    const launched = executeGraphRun({
      // 快照优先（checkpoint 状态由快照结构产生；坏快照回落现行版本——
      // resumeGraphJsonOf 单份，与 desktop 通道同源）
      graph: {
        ...graph,
        graphJson: resumeGraphJsonOf(graph.graphJson, run.graphJsonSnapshot),
      },
      task,
      // inputs 仅降级全新执行路径消费（断点重入 null 输入，输入态在
      // checkpoint 里）；空对象在 core 降级分支经 inputSchema 归一
      // （default 填充/required 缺失抛 resume_inputs_invalid——review I-1
      // 修复，此前「default 兜底」宣称不实）
      inputs: {},
      triggerType: 'retry',
      attempt: 1,
      abort: abort.signal,
      workspace: { id: workspace.id, directoryPath: workspace.directoryPath },
      onRunId: resolveRunId,
      resumeFromRunId: runId,
      ...(resumePayload !== undefined ? { resumePayload } : {}),
    });
    void launched
      .catch((e): 'failed' => {
        rejectRunId(e);
        this.logger.error(`图断点续跑失败 ${graph.id} ${String(e)}`);
        return 'failed';
      })
      .finally(() => {
        // NF-10：任务占位随收尾链提交后释放（executeGraphRun settle 时
        // advanceTask 已落库——此后 tick 读到的相位已前进，窗口不存在）
        if (task) {
          inflight.delete(task.id);
        }
        graphTestInflight.delete(graph.id);
      });
    return { runId: await newRunIdPromise };
  }

  /** 工作空间解析：缺省挂用户最近一个空间（id desc，session create 同
   *  口径）；显式传入校验归属——图节点文件操作的沙箱基目录 */
  private async resolveWorkspace(workspaceId?: number): Promise<{
    id: number;
    directoryPath: string | null;
  }> {
    const workspace =
      workspaceId == null
        ? await this.prisma.workspace.findFirst({
            where: { userId: COMPANION_USER_ID },
            orderBy: { id: 'desc' },
          })
        : await this.prisma.workspace.findFirst({
            where: { id: workspaceId, userId: COMPANION_USER_ID },
          });
    if (!workspace) {
      throw new Error('WORKSPACE_NOT_FOUND');
    }
    return workspace;
  }
}
