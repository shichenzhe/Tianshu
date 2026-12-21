// 四期三线 server 执行（spec 2026-11-29）Task 3：uitest-run 九通道 HTTP
// e2e——调度面五段（schedule-create member 可建 R89 + schedule-list 含
// createdBy 显示名/nextRunAt/enabled + delete/toggle/run-now 创建者或
// owner 403+审计 R89）/运行面四段（case-run 受理 202 {accepted} + 审计
// caseRun；run-list/run-get 全员可读 R95；run-artifact 白名单 Review
// Focus 1：runs/baselines 前缀 + resolve 含数据根守卫，逃逸与白名单外
// 400）/REST automation 面 userId=null 不可见（R98 零回归——团队行不进
// 既有列表）+ activity 流含 scheduleCreate（TEAM_ACTIVITY_ACTIONS 扩）/
// CAPABILITIES 含 uitestRun + ENDPOINTS.uitestRun 九键全路径（protocol
// 单源三上报点自动生效）。真装配照 case-library.controller.spec harness
// （真实守卫链 + 拦截器 + 过滤器 + 临时库）；执行器替身 provider 覆盖
// （通道面不起真浏览器供给链——执行语义 T2 spec 已钉）；schedule-run-now
// 背景批经真实 executeTask 链（graphExecutorRuntime + 批 runtime fake
// 装配，照 uitest-batch.spec 同款）断言批真跑（automationRun 聚合落行）。
// 装配面 fake（执行器替身 enqueue 等——无 await 表达式）引出
// require-await——照 uitest-batch.spec / graph-checkpoint-store.spec 先例
// 文件级熄灭（本仓既有告警姿态：unsafe-* 仍留 warn）。
/* eslint-disable @typescript-eslint/require-await */
import { INestApplication } from '@nestjs/common';
import * as http from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import request from 'supertest';
import { CAPABILITIES, ENDPOINTS } from '@tianshu/protocol';
import { CentralCaseService } from 'src/modules/team/central-case.service';
import { UitestRunRepository } from 'src/modules/team/uitest-run.repository';
import { UitestExecutorService } from 'src/modules/team/uitest-executor.service';
import { TeamMemberService } from 'src/modules/team/team-member.service';
import { inflight } from 'src/modules/automation/automation-inflight';
import {
  installUitestBatchRuntime,
  resetUitestBatchRuntimeForTest,
} from 'src/modules/automation/uitest-batch';
import {
  installGraphExecutorRuntime,
  resetGraphExecutorRuntime,
} from 'src/core/graph/executor-runtime';
import { LoggerFactory } from 'src/commons/log/logger-factory';
import { createTestDb, type TestDb } from '../support/test-db';
import { createTeamTestApp } from './team-test-app';
import { asApiBody } from '../helpers/api-body';
import { waitForAsync } from '../support/wait-for';

/** 轮询等待（schedule-run-now 背景批收尾无同步完成面——run 行终态轮询；
 *  谓词可异步、为假即重试；谓词抛错同样重试、预算耗尽后抛最后一个错——原实现抛错即红；节拍随
 *  共享助手统一为 20ms，原 25ms）：实现单源在 support/wait-for 的
 *  waitForAsync，这里只留预算（5s）与超时文案 */
const waitFor = (
  assertion: () => boolean | Promise<boolean>,
  timeoutMs = 5000,
): Promise<void> =>
  waitForAsync(async () => {
    if (!(await assertion())) throw new Error('waitFor 超时');
  }, timeoutMs);

describe('UitestRunController（四期三线 server 执行 spec 2026-11-29）', () => {
  let db: TestDb;
  let app: INestApplication;
  let server: http.Server;
  let svc: TeamMemberService;
  let runRepo: UitestRunRepository;
  let executorEnqueue: jest.Mock;
  const TOKEN_KEY = 'TIANSHU_TOKEN';
  const STATIC_TOKEN = 'st-uitest-run-test';
  let originalToken: string | undefined;
  // 身份夹具：owner 全量、甲=建调度者、乙=其他 member（权限矩阵两腿）
  let ownerAk = '';
  let jiaAk = '';
  let jiaMemberId = '';
  let yiAk = '';
  let yiMemberId = '';
  const JIA_NAME = '成员甲';

  const bearer = () => ({ Authorization: `Bearer ${STATIC_TOKEN}` });

  /** 成员请求头（静态 token + 成员 AK 双凭证） */
  const asMember = (ak: string) => ({
    Authorization: `Bearer ${STATIC_TOKEN}`,
    'X-Tianshu-Member': ak,
  });

  /** 建一条团队调度（默认载荷，可覆写），回 {taskId} */
  const createSchedule = async (
    ak: string,
    overrides: Record<string, unknown> = {},
  ) => {
    const res = await request(server)
      .post('/uitest-run/schedule-create')
      .set(asMember(ak))
      .send({
        name: '回归批',
        scheduleJson: JSON.stringify({
          mode: 'interval',
          value: 30,
          unit: 'minute',
        }),
        centralCaseIds: ['case-1', 'case-2'],
        ...overrides,
      })
      .expect(200);
    return asApiBody<{ taskId: number }>(res).data;
  };

  beforeAll(async () => {
    originalToken = process.env[TOKEN_KEY];
    delete process.env[TOKEN_KEY]; // claim 前置校验逐请求读 env——先删后设
    db = await createTestDb();
    executorEnqueue = jest.fn();
    // 受理面缺省 true（批 7 boolean 契约——拒面用例以 mockReturnValueOnce
    // 单次覆写 false；mockClear 只清调用记录不清实现）
    executorEnqueue.mockReturnValue(true);
    const executorStub = {
      enqueue: executorEnqueue,
      runOnce: jest.fn(async () => {
        throw new Error('替身不执行');
      }),
      queueDepth: jest.fn(() => 0),
    };
    const booted = await createTeamTestApp(
      db,
      [],
      [{ token: UitestExecutorService, useValue: executorStub }],
    );
    app = booted.app;
    server = booted.server;
    svc = app.get(TeamMemberService);
    runRepo = app.get(UitestRunRepository);
    process.env[TOKEN_KEY] = STATIC_TOKEN;
    // owner 认领 + 两名普通成员（甲/乙）——AK 明文夹具供 HTTP 双凭证
    const claimed = await request(server)
      .post('/team/claim-owner')
      .set(bearer())
      .send({ displayName: '站长' })
      .expect(200);
    ownerAk = asApiBody<{ ak: string }>(claimed).data.ak;
    jiaAk = (
      await svc.joinByInvite(
        (await svc.createInviteCode({})).inviteCode,
        JIA_NAME,
      )
    ).ak;
    jiaMemberId = (await svc.resolveByAk(jiaAk))!.memberId;
    yiAk = (
      await svc.joinByInvite(
        (await svc.createInviteCode({})).inviteCode,
        '成员乙',
      )
    ).ak;
    yiMemberId = (await svc.resolveByAk(yiAk))!.memberId;
  }, 120_000);

  afterAll(async () => {
    await app.close();
    app.get(LoggerFactory).closeAll();
    await db.cleanup();
    resetGraphExecutorRuntime();
    resetUitestBatchRuntimeForTest();
    if (originalToken === undefined) {
      delete process.env[TOKEN_KEY];
    } else {
      process.env[TOKEN_KEY] = originalToken;
    }
  });

  describe('POST /uitest-run/schedule-create 与 GET /uitest-run/schedule-list', () => {
    it('member 可建（R89）：行落 targetKind=uitest + createdByMemberId + userId=null + audit scheduleCreate', async () => {
      const created = await createSchedule(jiaAk, { name: '冒烟批' });
      expect(created.taskId).toBeGreaterThan(0);
      const row = await db.prisma.automationTask.findUniqueOrThrow({
        where: { id: created.taskId },
      });
      expect(row).toMatchObject({
        targetKind: 'uitest',
        createdByMemberId: jiaMemberId,
        userId: null,
        enabled: true,
        status: 'active',
        prompt: '',
      });
      // 目标快照 + 调度（computeNextRun 首点已算——nextRunAt 非空）
      expect(JSON.parse(row.uitestTargetJson ?? '{}')).toEqual({
        centralCaseIds: ['case-1', 'case-2'],
      });
      expect(row.nextRunAt).not.toBeNull();
      // 审计（detail 记 taskId）
      const log = await db.prisma.memberActionLog.findFirst({
        where: { action: 'scheduleCreate', memberId: jiaMemberId },
      });
      expect(log).toBeTruthy();
      expect(log!.detail).toContain(`taskId=${created.taskId}`);
    });

    it('非法 scheduleJson → 400（real status——通道面可判）', async () => {
      await request(server)
        .post('/uitest-run/schedule-create')
        .set(asMember(jiaAk))
        .send({
          name: '坏调度',
          scheduleJson: 'not-json',
          centralCaseIds: ['case-1'],
        })
        .expect(400);
    });

    it('varsOverride（EN2 工程版批 1）：合法字符串键值入目标快照；非字符串值 400（real status）', async () => {
      const created = await createSchedule(jiaAk, {
        name: '覆盖层批',
        varsOverride: { env: 'prod' },
      });
      const row = await db.prisma.automationTask.findUniqueOrThrow({
        where: { id: created.taskId },
      });
      expect(JSON.parse(row.uitestTargetJson ?? '{}')).toEqual({
        centralCaseIds: ['case-1', 'case-2'],
        varsOverride: { env: 'prod' },
      });
      // 非法值域（数组/数值）→ 400（与执行面 uitestTargetSchema 同源校验）
      await request(server)
        .post('/uitest-run/schedule-create')
        .set(asMember(jiaAk))
        .send({
          name: '坏覆盖层',
          scheduleJson: JSON.stringify({
            mode: 'interval',
            value: 30,
            unit: 'minute',
          }),
          centralCaseIds: ['case-1'],
          varsOverride: { env: ['prod'] },
        })
        .expect(400);
    });

    it('list 含 createdBy 显示名/nextRunAt/enabled/centralCaseIds；owner 与 member 同读；行级 mine 两态（本人行 true/他人行 false——T5 fix F1 创建者自管理显示面）', async () => {
      const created = await createSchedule(jiaAk, { name: '列表批' });
      // 甲=创建者本人行 → mine=true；owner/乙=他人行 → mine=false
      for (const [ak, mine] of [
        [jiaAk, true],
        [ownerAk, false],
        [yiAk, false],
      ] as const) {
        const res = await request(server)
          .get('/uitest-run/schedule-list')
          .set(asMember(ak))
          .expect(200);
        const row = asApiBody<Array<Record<string, unknown>>>(res).data.find(
          (t) => t.taskId === created.taskId,
        );
        expect(row).toBeTruthy();
        expect(row).toMatchObject({
          name: '列表批',
          enabled: true,
          createdBy: JIA_NAME,
          centralCaseIds: ['case-1', 'case-2'],
          mine,
        });
        expect(row!.nextRunAt).toBeTruthy();
        expect(row!.scheduleText).toBeTruthy();
      }
    });
  });

  describe('权限矩阵：schedule-delete/toggle/run-now（创建者或 owner，R89）', () => {
    let taskId = 0;

    beforeEach(async () => {
      taskId = (await createSchedule(jiaAk, { name: '矩阵批' })).taskId;
    });

    it('他人 member 三写面 → 403（real status）+ forbidden 审计；行不动', async () => {
      const del = await request(server)
        .post('/uitest-run/schedule-delete')
        .set(asMember(yiAk))
        .send({ taskId })
        .expect(403);
      expect(asApiBody(del).success).toBe(false);
      const tog = await request(server)
        .post('/uitest-run/schedule-toggle')
        .set(asMember(yiAk))
        .send({ taskId, enabled: false })
        .expect(403);
      expect(asApiBody(tog).success).toBe(false);
      const now = await request(server)
        .post('/uitest-run/schedule-run-now')
        .set(asMember(yiAk))
        .send({ taskId })
        .expect(403);
      expect(asApiBody(now).success).toBe(false);
      const forbids = await db.prisma.memberActionLog.findMany({
        where: { action: 'forbidden' },
      });
      expect(forbids.length).toBeGreaterThanOrEqual(3);
      // 行未被动
      const row = await db.prisma.automationTask.findUniqueOrThrow({
        where: { id: taskId },
      });
      expect(row.enabled).toBe(true);
    });

    it('owner 全量：delete/toggle/run-now 放行 + 三 action 审计落行', async () => {
      const tog = await request(server)
        .post('/uitest-run/schedule-toggle')
        .set(asMember(ownerAk))
        .send({ taskId, enabled: false })
        .expect(200);
      expect(asApiBody(tog).success).toBe(true);
      const togLog = await db.prisma.memberActionLog.findFirst({
        where: { action: 'scheduleToggle' },
      });
      expect(togLog).toBeTruthy();
      expect(togLog!.detail).toContain('enabled=false');
      const row = await db.prisma.automationTask.findUniqueOrThrow({
        where: { id: taskId },
      });
      expect(row.enabled).toBe(false);
      // 重新启用 → status 回 active（toggleTask 镜像）
      await request(server)
        .post('/uitest-run/schedule-toggle')
        .set(asMember(ownerAk))
        .send({ taskId, enabled: true })
        .expect(200);
      const reRow = await db.prisma.automationTask.findUniqueOrThrow({
        where: { id: taskId },
      });
      expect(reRow.enabled).toBe(true);
      expect(reRow.status).toBe('active');
      expect(reRow.statusNote).toBeNull();
    });

    it('创建者本人放行 + scheduleRunNow 背景批真跑（automationRun 聚合落行）', async () => {
      // 装配真实批链（graphExecutorRuntime + fake 批 runtime）——
      // schedule-run-now 经 executeTask → executeUitestTask 背景执行
      const replayCalls: string[] = [];
      installGraphExecutorRuntime({
        db: db.prisma,
        runs: {
          createRun: jest.fn(async () => 0),
          finishRun: jest.fn(async () => {}),
        },
      });
      installUitestBatchRuntime({
        loadCase: async (id) => ({ id, name: `用例${id}` }),
        replay: async (_memberId, centralCaseId) => {
          replayCalls.push(centralCaseId);
          return {
            id: `run-${centralCaseId}`,
            status: 'passed',
            passedSteps: 2,
            failedSteps: 0,
            totalSteps: 2,
            durationMs: 90,
          };
        },
        audit: async () => {},
      });
      const runNowTaskId = (await createSchedule(jiaAk, { name: '立即批' }))
        .taskId;
      const res = await request(server)
        .post('/uitest-run/schedule-run-now')
        .set(asMember(jiaAk))
        .send({ taskId: runNowTaskId })
        .expect(202);
      expect(asApiBody<{ accepted: boolean }>(res).data).toEqual({
        accepted: true,
      });
      await waitFor(async () => {
        const run = await db.prisma.automationRun.findFirst({
          where: { taskId: runNowTaskId },
        });
        return run !== null && run.uitestResultJson !== null;
      });
      const run = await db.prisma.automationRun.findFirstOrThrow({
        where: { taskId: runNowTaskId },
      });
      expect(run.status).toBe('success');
      const items = JSON.parse(run.uitestResultJson ?? '[]') as Array<{
        centralCaseId: string;
      }>;
      expect(items.map((i) => i.centralCaseId)).toEqual(['case-1', 'case-2']);
      expect(replayCalls).toEqual(['case-1', 'case-2']);
      const log = await db.prisma.memberActionLog.findFirst({
        where: { action: 'scheduleRunNow' },
      });
      expect(log).toBeTruthy();
      expect(log!.detail).toContain(`taskId=${runNowTaskId}`);
      // 手动触发不消耗调度字段（repo.runNow 同口径）
      const row = await db.prisma.automationTask.findUniqueOrThrow({
        where: { id: runNowTaskId },
      });
      expect(row.lastRunAt).toBeNull();
    }, 15000);

    it('scheduleRunNow 同任务在途（inflight 预置）→ HTTP 409 + 信封 code 4090（批 8 F4 语义统一——ConflictException 经 TeamStatusFilter 直出，与 caseRun 批 7 对齐）', async () => {
      // 预置模块级共享 inflight（模拟调度 tick/前次手动批在途——键为
      // task.id）；inflight 跨用例共享，finally 必清防污染其他用例
      inflight.set(taskId, new AbortController());
      const auditBefore = await db.prisma.memberActionLog.count({
        where: { action: 'scheduleRunNow', memberId: jiaMemberId },
      });
      try {
        const res = await request(server)
          .post('/uitest-run/schedule-run-now')
          .set(asMember(jiaAk))
          .send({ taskId })
          .expect(409);
        expect(asApiBody(res)).toMatchObject({
          code: '4090',
          success: false,
          data: null,
          message: '任务正在执行中',
        });
        // 拒面不落 scheduleRunNow 审计（logAction 在受理之后——拒即短路）
        expect(
          await db.prisma.memberActionLog.count({
            where: { action: 'scheduleRunNow', memberId: jiaMemberId },
          }),
        ).toBe(auditBefore);
        // 背景批未启动（拒在 executeTask 之前——automationRun 零行）
        expect(await db.prisma.automationRun.count({ where: { taskId } })).toBe(
          0,
        );
      } finally {
        inflight.delete(taskId);
      }
    });

    it('delete 级联 run 行 + scheduleDelete 审计；未知/非 uitest 任务 4040', async () => {
      // 造一条 prompt 任务（不得被团队通道删除）
      const promptTask = await db.prisma.automationTask.create({
        data: {
          name: 'prompt 任务',
          prompt: 'p',
          workspaceId: 0,
          modelId: 1,
          scheduleJson: '{"mode":"interval","value":30,"unit":"minute"}',
          scheduleText: '每 30 分钟',
          missedPolicy: 'skip',
          accessMode: 'default',
          enabled: true,
          status: 'active',
          targetKind: 'prompt',
          userId: 1,
        },
      });
      await request(server)
        .post('/uitest-run/schedule-delete')
        .set(asMember(ownerAk))
        .send({ taskId: promptTask.id })
        .expect(200)
        .expect((res) => {
          // 统一包装 code 4040（团队写面不存在——NotFoundException 不在此翻译）
          expect(asApiBody(res).code).toBe('4040');
        });
      expect(
        await db.prisma.automationTask.findUnique({
          where: { id: promptTask.id },
        }),
      ).not.toBeNull();

      const taskId = (await createSchedule(jiaAk, { name: '删除批' })).taskId;
      await db.prisma.automationRun.create({
        data: {
          taskId,
          triggerType: 'schedule',
          status: 'success',
          startedAt: new Date(),
          finishedAt: new Date(),
        },
      });
      await request(server)
        .post('/uitest-run/schedule-delete')
        .set(asMember(jiaAk))
        .send({ taskId })
        .expect(200);
      expect(
        await db.prisma.automationTask.findUnique({ where: { id: taskId } }),
      ).toBeNull();
      expect(await db.prisma.automationRun.count({ where: { taskId } })).toBe(
        0,
      );
      const log = await db.prisma.memberActionLog.findFirst({
        where: { action: 'scheduleDelete' },
      });
      expect(log).toBeTruthy();
      expect(log!.detail).toContain(`taskId=${taskId}`);
      // prompt 任务仍在（未被误删）
      expect(
        await db.prisma.automationTask.findUnique({
          where: { id: promptTask.id },
        }),
      ).not.toBeNull();
    });
  });

  describe('运行面：case-run / run-list / run-get（R95/R100）', () => {
    let caseId = '';

    beforeAll(async () => {
      // 造一条中心用例（caseRun 存在性预检用——走 service 直建免 HTTP 往返）
      const centralCases = app.get(CentralCaseService);
      caseId = (
        await centralCases.createCase(
          {
            name: '登录流程',
            baseUrl: 'https://example.com',
            stepsJson: '[]',
          },
          { memberId: jiaMemberId, role: 'member' },
        )
      ).id;
    });

    it('caseRun：member 可（R100）→ 202 {accepted:true} + enqueue 受理 + audit caseRun', async () => {
      executorEnqueue.mockClear();
      const res = await request(server)
        .post('/uitest-run/case-run')
        .set(asMember(jiaAk))
        .send({ centralCaseId: caseId })
        .expect(202);
      expect(asApiBody<{ accepted: boolean }>(res).data).toEqual({
        accepted: true,
      });
      expect(executorEnqueue).toHaveBeenCalledWith({
        centralCaseId: caseId,
        triggeredByMemberId: jiaMemberId,
        triggerType: 'manual',
      });
      const log = await db.prisma.memberActionLog.findFirst({
        where: { action: 'caseRun', memberId: jiaMemberId },
      });
      expect(log).toBeTruthy();
      expect(log!.detail).toContain(`centralCaseId=${caseId}`);
    });

    it('caseRun 中心不存在 → 统一包装 code 4040（受理前置，不空受理）', async () => {
      await request(server)
        .post('/uitest-run/case-run')
        .set(asMember(yiAk))
        .send({ centralCaseId: 'no-such-case' })
        .expect(200)
        .expect((res) => {
          expect(asApiBody(res).code).toBe('4040');
        });
      expect(executorEnqueue).not.toHaveBeenCalledWith({
        centralCaseId: 'no-such-case',
        triggeredByMemberId: yiMemberId,
        triggerType: 'manual',
      });
    });

    it('caseRun 在途（enqueue false）→ HTTP 409 + 信封 code 4090（批 7 竞态显式化——ConflictException 经 TeamStatusFilter 直出 real status）', async () => {
      executorEnqueue.mockClear();
      executorEnqueue.mockReturnValueOnce(false);
      const auditBefore = await db.prisma.memberActionLog.count({
        where: { action: 'caseRun', memberId: jiaMemberId },
      });
      const res = await request(server)
        .post('/uitest-run/case-run')
        .set(asMember(jiaAk))
        .send({ centralCaseId: caseId })
        .expect(409);
      expect(asApiBody(res)).toMatchObject({
        code: '4090',
        success: false,
        data: null,
        message: '用例正在执行中，请稍后再试',
      });
      expect(executorEnqueue).toHaveBeenCalledWith({
        centralCaseId: caseId,
        triggeredByMemberId: jiaMemberId,
        triggerType: 'manual',
      });
      // 拒面不落 caseRun 审计（logAction 在受理之后——拒即短路）
      expect(
        await db.prisma.memberActionLog.count({
          where: { action: 'caseRun', memberId: jiaMemberId },
        }),
      ).toBe(auditBefore);
    });

    it('run-list：centralCaseId 过滤 + limit 钳制（缺省 50 上限 200——通道层防守）', async () => {
      // 造 3 条 run（同用例）
      for (let i = 0; i < 3; i++) {
        const { id } = await runRepo.createRun({
          centralCaseId: caseId,
          triggerType: i === 0 ? 'manual' : 'schedule',
          stepsSnapshotJson: '[]',
          triggeredByMemberId: jiaMemberId,
        });
        await runRepo.finishRun(id, {
          status: 'passed',
          stepTotal: 2,
          stepPassed: 2,
          stepFailed: 0,
        });
      }
      for (const ak of [ownerAk, yiAk]) {
        const res = await request(server)
          .get('/uitest-run/run-list')
          .query({ centralCaseId: caseId })
          .set(asMember(ak))
          .expect(200);
        const rows = asApiBody<Array<Record<string, unknown>>>(res).data;
        expect(rows).toHaveLength(3);
        expect(rows[0]).toMatchObject({
          centralCaseId: caseId,
          triggeredBy: JIA_NAME,
          status: 'passed',
        });
      }
      // limit=2 → 恰 2 行；limit=999 → 钳上限 200 后全量（仅 3 行在库）
      const limited = await request(server)
        .get('/uitest-run/run-list')
        .query({ centralCaseId: caseId, limit: 2 })
        .set(asMember(yiAk))
        .expect(200);
      expect(
        asApiBody<Array<Record<string, unknown>>>(limited).data,
      ).toHaveLength(2);
      const clamped = await request(server)
        .get('/uitest-run/run-list')
        .query({ centralCaseId: caseId, limit: 999 })
        .set(asMember(yiAk))
        .expect(200);
      expect(
        asApiBody<Array<Record<string, unknown>>>(clamped).data,
      ).toHaveLength(3);
    });

    it('run-get：详情含步骤快照与步骤行；未知 id 404（real status）', async () => {
      const { id } = await runRepo.createRun({
        centralCaseId: caseId,
        triggerType: 'manual',
        stepsSnapshotJson: '[{"kind":"act","action":"goto","url":"/"}]',
        triggeredByMemberId: jiaMemberId,
      });
      await runRepo.appendStep(id, {
        stepIndex: 0,
        stepTitle: 'goto',
        status: 'passed',
        durationMs: 12,
      });
      await runRepo.finishRun(id, {
        status: 'passed',
        stepTotal: 1,
        stepPassed: 1,
        stepFailed: 0,
      });
      const res = await request(server)
        .get('/uitest-run/run-get')
        .query({ runId: id })
        .set(asMember(yiAk))
        .expect(200);
      const detail = asApiBody<Record<string, unknown>>(res).data;
      expect(detail).toMatchObject({ id, status: 'passed', stepTotal: 1 });
      expect(detail.stepsSnapshotJson).toContain('goto');
      expect(detail.steps).toHaveLength(1);

      await request(server)
        .get('/uitest-run/run-get')
        .query({ runId: 'no-such-run' })
        .set(asMember(yiAk))
        .expect(404);
    });
  });

  describe('run-artifact 白名单（Review Focus 1）', () => {
    it('合法 runs/baselines 前缀 → 200 {mime, dataBase64}；逃逸与白名单外 400；未知文件 404', async () => {
      const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const runShot = join(
        db.dataRoot,
        'uitest',
        'runs',
        'run-9',
        'step-1.png',
      );
      mkdirSync(dirname(runShot), { recursive: true });
      writeFileSync(runShot, png);
      const baseline = join(
        db.dataRoot,
        'uitest',
        'baselines',
        'case-x',
        'step-2.png',
      );
      mkdirSync(dirname(baseline), { recursive: true });
      writeFileSync(baseline, png);

      const okRuns = await request(server)
        .get('/uitest-run/run-artifact')
        .query({ relPath: 'uitest/runs/run-9/step-1.png' })
        .set(asMember(yiAk))
        .expect(200);
      expect(
        asApiBody<{ mime: string; dataBase64: string }>(okRuns).data,
      ).toEqual({
        mime: 'image/png',
        dataBase64: png.toString('base64'),
      });
      const okBaselines = await request(server)
        .get('/uitest-run/run-artifact')
        .query({ relPath: 'uitest/baselines/case-x/step-2.png' })
        .set(asMember(yiAk))
        .expect(200);
      expect(asApiBody<{ mime: string }>(okBaselines).data.mime).toBe(
        'image/png',
      );

      // ../ 逃逸（前缀合法但 resolve 出数据根）→ 400
      await request(server)
        .get('/uitest-run/run-artifact')
        .query({ relPath: 'uitest/runs/../../secret.txt' })
        .set(asMember(yiAk))
        .expect(400);
      // 白名单外前缀 → 400
      await request(server)
        .get('/uitest-run/run-artifact')
        .query({ relPath: 'attachments/a.png' })
        .set(asMember(yiAk))
        .expect(400);
      // 前缀合法但文件不存在 → 404
      await request(server)
        .get('/uitest-run/run-artifact')
        .query({ relPath: 'uitest/runs/none/step-1.png' })
        .set(asMember(yiAk))
        .expect(404);
    });

    it('子树逃逸（终审 I1）：前缀合法且 resolve 后在数据根内但出 uitest/runs|baselines 子树 → 400', async () => {
      // 逃逸目标真落文件（library/ 与 other/ 各一）——修复前该向量两关
      // （字符串前缀 + 数据根 containment）全过、200 真读宿主图像；修复
      // 后子树 containment 拦截 400
      const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      for (const rel of ['library/x.png', 'other/x.png']) {
        const target = join(db.dataRoot, ...rel.split('/'));
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, png);
      }
      for (const relPath of [
        'uitest/runs/../../library/x.png',
        'uitest/baselines/../../other/x.png',
      ]) {
        await request(server)
          .get('/uitest-run/run-artifact')
          .query({ relPath })
          .set(asMember(yiAk))
          .expect(400);
      }
    });
  });

  describe('run-trace-read（批 5 EN13）', () => {
    it('run 存在且有档 → 200 {trace: 对象}；旧 run 无档 → 200 {trace: null}（非 404，桌面 traceRead 同语义）；未知 runId 404（照 runGet 直出）', async () => {
      const { id } = await runRepo.createRun({
        centralCaseId: 'case-trace',
        triggerType: 'manual',
        stepsSnapshotJson: '[]',
        triggeredByMemberId: jiaMemberId,
      });
      // 旧 run 面：行在场但盘上无 trace.json → {trace:null} 不 404
      const oldRun = await request(server)
        .get('/uitest-run/run-trace-read')
        .query({ runId: id })
        .set(asMember(yiAk))
        .expect(200);
      expect(asApiBody<{ trace: unknown }>(oldRun).data.trace).toBeNull();

      // 有档面：executor 落盘形 fixture（version/runId/caseId/steps/network）
      const fixture = {
        version: 1,
        runId: id,
        caseId: 'case-trace',
        finishedAt: 1765300000000,
        steps: [
          {
            index: 0,
            kind: 'goto',
            status: 'passed',
            durationMs: 42,
            startedAt: 1765299999000,
            network: [],
          },
        ],
        network: [],
        networkBuffered: 0,
      };
      const tracePath = join(db.dataRoot, 'uitest', 'runs', id, 'trace.json');
      mkdirSync(dirname(tracePath), { recursive: true });
      writeFileSync(tracePath, JSON.stringify(fixture));
      const ok = await request(server)
        .get('/uitest-run/run-trace-read')
        .query({ runId: id })
        .set(asMember(yiAk))
        .expect(200);
      expect(asApiBody<{ trace: unknown }>(ok).data.trace).toEqual(fixture);

      // 档损坏（非合法 JSON）→ 宽容 {trace:null}（前端段隐藏不报错）
      writeFileSync(tracePath, 'not-json{');
      const damaged = await request(server)
        .get('/uitest-run/run-trace-read')
        .query({ runId: id })
        .set(asMember(yiAk))
        .expect(200);
      expect(asApiBody<{ trace: unknown }>(damaged).data.trace).toBeNull();

      // 未知 runId → 404 real status（照 run-get 先例——不落 getRun 即拒，
      // 亦封死 relPath 形 runId 的路径拼接面）
      await request(server)
        .get('/uitest-run/run-trace-read')
        .query({ runId: 'no-such-run' })
        .set(asMember(yiAk))
        .expect(404);
    });
  });

  describe('flake-summary（工程版批 6 EN15——zod 校验 + 未知 id 剔除 + retryCount 附带）', () => {
    let flakyCaseId = '';
    let zeroCaseId = '';
    let brokenCfgCaseId = '';

    beforeAll(async () => {
      const centralCases = app.get(CentralCaseService);
      flakyCaseId = (
        await centralCases.createCase(
          {
            name: '抖动用例',
            baseUrl: 'https://example.com',
            stepsJson: '[]',
            configJson: JSON.stringify({ retryCount: 2 }),
          },
          { memberId: jiaMemberId, role: 'member' },
        )
      ).id;
      zeroCaseId = (
        await centralCases.createCase(
          {
            name: '零跑用例',
            baseUrl: 'https://example.com',
            stepsJson: '[]',
          },
          { memberId: jiaMemberId, role: 'member' },
        )
      ).id;
      // configJson 损坏行（直插——service 面不产坏档；retryCount 宽容回 0）
      brokenCfgCaseId = (
        await db.prisma.centralTestCase.create({
          data: {
            name: '坏配置用例',
            baseUrl: 'https://example.com',
            stepsJson: '[]',
            configJson: 'not-json{',
            createdByMemberId: jiaMemberId,
            lastModifiedByMemberId: jiaMemberId,
          },
        })
      ).id;
      // flaky 用例近窗：1 passed + 1 failed（终态混态）
      for (const status of ['passed', 'failed'] as const) {
        const { id } = await runRepo.createRun({
          centralCaseId: flakyCaseId,
          triggerType: 'manual',
          stepsSnapshotJson: '[]',
          triggeredByMemberId: jiaMemberId,
        });
        await runRepo.finishRun(id, {
          status,
          stepTotal: 1,
          stepPassed: status === 'passed' ? 1 : 0,
          stepFailed: status === 'failed' ? 1 : 0,
        });
      }
    });

    it('全员可读（R95）：存在 case 聚合行含 retryCount；零 run → 零值行；未知 id 结果集剔除（不泄露存在性——桌面 getCase 归属剔除同语义）', async () => {
      const res = await request(server)
        .post('/uitest-run/flake-summary')
        .set(asMember(yiAk))
        .send({
          centralCaseIds: [
            flakyCaseId,
            zeroCaseId,
            'no-such-case',
            brokenCfgCaseId,
          ],
        })
        .expect(200);
      const rows = asApiBody<Array<Record<string, unknown>>>(res).data;
      // 未知 id 剔除；其余三行按输入序（ FlakeSummary 键控 + centralCaseId 透出）
      expect(rows).toHaveLength(3);
      expect(rows[0]).toEqual({
        centralCaseId: flakyCaseId,
        flaky: true,
        failedCount: 1,
        passedCount: 1,
        total: 2,
        flakeRate: 0.5,
        retryCount: 2,
      });
      expect(rows[1]).toEqual({
        centralCaseId: zeroCaseId,
        flaky: false,
        failedCount: 0,
        passedCount: 0,
        total: 0,
        flakeRate: null,
        retryCount: 0,
      });
      expect(rows[2]).toMatchObject({
        centralCaseId: brokenCfgCaseId,
        retryCount: 0, // 坏档宽容回 0（读面不 500）
      });
    });

    it('zod 校验：空数组 / 超 200 / 非数组 / 非字符串项 → 400（real status，varsOverride 同源先例）', async () => {
      await request(server)
        .post('/uitest-run/flake-summary')
        .set(asMember(yiAk))
        .send({ centralCaseIds: [] })
        .expect(400);
      await request(server)
        .post('/uitest-run/flake-summary')
        .set(asMember(yiAk))
        .send({
          centralCaseIds: Array.from({ length: 201 }, (_, i) => `c-${i}`),
        })
        .expect(400);
      await request(server)
        .post('/uitest-run/flake-summary')
        .set(asMember(yiAk))
        .send({ centralCaseIds: 'not-array' })
        .expect(400);
      await request(server)
        .post('/uitest-run/flake-summary')
        .set(asMember(yiAk))
        .send({ centralCaseIds: [flakyCaseId, 42] })
        .expect(400);
    });
  });

  describe('批并发 option 注入（工程版批 6 EN14——uitestBatchConcurrency）', () => {
    /** 并发在途探针（max in-flight——并发度的可观测面） */
    function concurrencyProbe() {
      let inFlight = 0;
      let maxInFlight = 0;
      return {
        replay: async (_memberId: string, centralCaseId: string) => {
          inFlight++;
          maxInFlight = Math.max(maxInFlight, inFlight);
          await new Promise((resolve) => setTimeout(resolve, 25));
          inFlight--;
          return {
            id: `run-${centralCaseId}`,
            status: 'passed' as const,
            passedSteps: 1,
            failedSteps: 0,
            totalSteps: 1,
          };
        },
        max: () => maxInFlight,
      };
    }

    /** 走 schedule-run-now 真链（executeTask → executeUitestTask → 批 runtime）收尾 */
    async function runBatchToCompletion(taskId: number): Promise<void> {
      await request(server)
        .post('/uitest-run/schedule-run-now')
        .set(asMember(jiaAk))
        .send({ taskId })
        .expect(202);
      await waitFor(async () => {
        const run = await db.prisma.automationRun.findFirst({
          where: { taskId },
        });
        return run !== null && run.uitestResultJson !== null;
      });
    }

    beforeEach(() => {
      installGraphExecutorRuntime({
        db: db.prisma,
        runs: {
          createRun: jest.fn(async () => 0),
          finishRun: jest.fn(async () => {}),
        },
      });
    });

    it('option 缺席 → 缺省 2：两用例同时在途；option=1 → 串行（maxInFlight=1）；非法值回缺省 2', async () => {
      // ① 无 option 行：缺省并发 2（EN14 clamp 1..4 缺省 2）
      let probe = concurrencyProbe();
      installUitestBatchRuntime({
        loadCase: async (id) => ({ id, name: `用例${id}` }),
        replay: probe.replay,
        audit: async () => {},
      });
      const taskDefault = (await createSchedule(jiaAk, { name: '并发缺省批' }))
        .taskId;
      await runBatchToCompletion(taskDefault);
      expect(probe.max()).toBe(2);

      // ② option=1：串行（领任务侧并发 1——worker 池收缩）
      await db.prisma.option.create({
        data: { type: 'app', name: 'uitestBatchConcurrency', value: '1' },
      });
      probe = concurrencyProbe();
      installUitestBatchRuntime({
        loadCase: async (id) => ({ id, name: `用例${id}` }),
        replay: probe.replay,
        audit: async () => {},
      });
      const taskSerial = (await createSchedule(jiaAk, { name: '并发串行批' }))
        .taskId;
      await runBatchToCompletion(taskSerial);
      expect(probe.max()).toBe(1);

      // ③ 非法值（非 JSON number）→ 回缺省 2（批不被配置面拖垮）
      await db.prisma.option.deleteMany({
        where: { type: 'app', name: 'uitestBatchConcurrency' },
      });
      await db.prisma.option.create({
        data: { type: 'app', name: 'uitestBatchConcurrency', value: '"fast"' },
      });
      probe = concurrencyProbe();
      installUitestBatchRuntime({
        loadCase: async (id) => ({ id, name: `用例${id}` }),
        replay: probe.replay,
        audit: async () => {},
      });
      const taskFallback = (
        await createSchedule(jiaAk, { name: '并发回缺省批' })
      ).taskId;
      await runBatchToCompletion(taskFallback);
      expect(probe.max()).toBe(2);

      await db.prisma.option.deleteMany({
        where: { type: 'app', name: 'uitestBatchConcurrency' },
      });
    }, 30000);
  });

  describe('capability 与 activity 流', () => {
    it('CAPABILITIES 含 uitestRun；ENDPOINTS.uitestRun 全键全路径串（三线九段+五线 follow 两段+批 5 runTraceRead）', () => {
      expect(CAPABILITIES).toContain('uitestRun');
      expect(ENDPOINTS.uitestRun).toEqual({
        scheduleCreate: 'uitest-run/schedule-create',
        scheduleList: 'uitest-run/schedule-list',
        scheduleDelete: 'uitest-run/schedule-delete',
        scheduleToggle: 'uitest-run/schedule-toggle',
        scheduleRunNow: 'uitest-run/schedule-run-now',
        caseRun: 'uitest-run/case-run',
        runList: 'uitest-run/run-list',
        runGet: 'uitest-run/run-get',
        runArtifact: 'uitest-run/run-artifact',
        // 四期五线通知关注（2026-11-30 T2）扩两键：控制器在 follow.controller.ts
        followToggle: 'uitest-run/follow-toggle',
        followList: 'uitest-run/follow-list',
        // 工程版批 5（EN13 trace 轻量版）：run 终态 trace 读面
        runTraceRead: 'uitest-run/run-trace-read',
        // 工程版批 6（EN15）：用例列表抖动率聚合（centralCaseId 键控）
        flakeSummary: 'uitest-run/flake-summary',
      });
    });

    it('活动流含 scheduleCreate（TEAM_ACTIVITY_ACTIONS 扩五 action）', async () => {
      const feed = await svc.listActivity(100);
      expect(feed.some((a) => a.action === 'scheduleCreate')).toBe(true);
    });

    it('无成员头 → 401（@TeamFace 强制）', async () => {
      await request(server)
        .get('/uitest-run/schedule-list')
        .set(bearer())
        .expect(401);
    });
  });
});
