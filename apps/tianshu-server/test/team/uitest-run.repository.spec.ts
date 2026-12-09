// 四期三线 server 执行（spec 2026-11-29）Task 1：UitestRunRepository 数据层单测
// ——createRun/finishRun 落行与列断言（status/计数/finishedAt/automationRunId）/
// appendStep 顺序行（nullable 字段缺省 null）/listRuns centralCaseId 过滤+倒序
// +displayName 批量取回（含硬删兜底文案）+limit/getRun 聚合（摘要+快照+步骤行
// 升序）/failStaleRunning 只动 running（passed/error 终态不动）/迁移双方言列
// 一致核对（两方言 CREATE 列集与 ALTER 列逐一相等，且与 spec §3 列面钉死）。
// 真临时库照 createTestDb 先例；成员/中心用例行直插（displayName 取回面与
// TeamMember 表联动锚点）。
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TeamMemberService } from 'src/modules/team/team-member.service';
import { UitestRunRepository } from 'src/modules/team/uitest-run.repository';
import { REMOVED_MEMBER_NAME } from 'src/modules/team/member-display';
import { createTestDb, type TestDb } from '../support/test-db';

/** sha256 hex（直插成员行 akHash 造数用，与一线 service 内部同算法） */
function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

/** 从迁移 SQL 提取某表 CREATE TABLE 块内的列名序表（引号开头行） */
function createColumnsOf(sql: string, table: string): string[] {
  const match = sql.match(
    new RegExp(`CREATE TABLE "${table}" \\(([\\s\\S]*?)\\);`),
  );
  if (!match) throw new Error(`迁移 SQL 缺 ${table} 建表块`);
  return match[1]
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('"'))
    .map((line) => line.split('"')[1]);
}

/** 从迁移 SQL 提取全部 ALTER ADD COLUMN 的「表.列」序表 */
function alterColumnsOf(sql: string): string[] {
  return [...sql.matchAll(/ALTER TABLE "([^"]+)" ADD COLUMN "([^"]+)"/g)].map(
    (m) => `${m[1]}.${m[2]}`,
  );
}

/** 迁移 SQL 物理路径（test/team → prisma/<方言>/migrations/15_uitest_run） */
function migrationSql(dialect: '' | 'pg'): string {
  return join(
    __dirname,
    '..',
    '..',
    'prisma',
    dialect,
    'migrations',
    '15_uitest_run',
    'migration.sql',
  );
}

describe('UitestRunRepository（四期三线 server 执行 spec 2026-11-29）', () => {
  let db: TestDb;
  let teamMembers: TeamMemberService;
  let repo: UitestRunRepository;
  let zhangId: string; // 成员 张丰
  let liId: string; // 成员 李茜

  /** 直插成员行并回 id */
  async function insertMember(displayName: string): Promise<string> {
    const row = await db.prisma.teamMember.create({
      data: {
        displayName,
        role: 'member',
        akHash: sha256Hex(randomUUID()),
        status: 'active',
      },
    });
    return row.id;
  }

  /** 直插中心用例行并回 id（run 台账无外键，这里只为造数真实感） */
  async function insertCentralCase(name: string): Promise<string> {
    const row = await db.prisma.centralTestCase.create({
      data: {
        name,
        baseUrl: 'https://example.com',
        stepsJson: JSON.stringify([{ act: 'goto', url: '/login' }]),
        createdByMemberId: zhangId,
        lastModifiedByMemberId: zhangId,
      },
    });
    return row.id;
  }

  /** 直插 automationRun 行并回 id（批跑关联造数用） */
  async function insertAutomationRun(): Promise<number> {
    const row = await db.prisma.automationRun.create({
      data: { triggerType: 'schedule', status: 'running' },
    });
    return row.id;
  }

  /** 钉 startedAt（listRuns 倒序断言的确定性锚——@default(now()) 同毫秒不稳） */
  async function pinStartedAt(runId: string, startedAt: Date): Promise<void> {
    await db.prisma.testRun.update({
      where: { id: runId },
      data: { startedAt },
    });
  }

  beforeAll(async () => {
    db = await createTestDb();
    teamMembers = new TeamMemberService(db.prisma);
    repo = new UitestRunRepository(db.prisma, teamMembers);
    zhangId = await insertMember('张丰');
    liId = await insertMember('李茜');
  }, 120_000);

  afterAll(async () => {
    await db.cleanup();
  });

  describe('createRun / finishRun（落行与列断言）', () => {
    it('createRun：running 起始行，计数 0，automationRunId 缺省 null', async () => {
      const caseId = await insertCentralCase('登录冒烟');
      const created = await repo.createRun({
        centralCaseId: caseId,
        triggerType: 'manual',
        stepsSnapshotJson: JSON.stringify([{ act: 'goto', url: '/login' }]),
        triggeredByMemberId: zhangId,
      });
      expect(created.id).toBeTruthy();
      const row = await db.prisma.testRun.findUnique({
        where: { id: created.id },
      });
      expect(row).toMatchObject({
        centralCaseId: caseId,
        triggerType: 'manual',
        status: 'running',
        stepTotal: 0,
        stepPassed: 0,
        stepFailed: 0,
        triggeredByMemberId: zhangId,
        automationRunId: null,
        finishedAt: null,
        errorText: null,
      });
      expect(row!.stepsSnapshotJson).toBe(
        JSON.stringify([{ act: 'goto', url: '/login' }]),
      );
      expect(row!.startedAt).toBeInstanceOf(Date);
    });

    it('createRun：schedule 触发带 automationRunId 直存（批跑关联）', async () => {
      const caseId = await insertCentralCase('批跑用例');
      const autoRunId = await insertAutomationRun();
      const created = await repo.createRun({
        centralCaseId: caseId,
        triggerType: 'schedule',
        stepsSnapshotJson: '[]',
        triggeredByMemberId: liId,
        automationRunId: autoRunId,
      });
      const row = await db.prisma.testRun.findUnique({
        where: { id: created.id },
      });
      expect(row).toMatchObject({
        triggerType: 'schedule',
        automationRunId: autoRunId,
        triggeredByMemberId: liId,
      });
    });

    it('finishRun：终态/计数/finishedAt/errorText 落列', async () => {
      const caseId = await insertCentralCase('收尾用例');
      const { id } = await repo.createRun({
        centralCaseId: caseId,
        triggerType: 'manual',
        stepsSnapshotJson: '[]',
        triggeredByMemberId: zhangId,
      });
      await repo.finishRun(id, {
        status: 'passed',
        stepTotal: 3,
        stepPassed: 2,
        stepFailed: 1,
      });
      const row = await db.prisma.testRun.findUnique({ where: { id } });
      expect(row).toMatchObject({
        status: 'passed',
        stepTotal: 3,
        stepPassed: 2,
        stepFailed: 1,
        errorText: null,
      });
      expect(row!.finishedAt).toBeInstanceOf(Date);

      const { id: errId } = await repo.createRun({
        centralCaseId: caseId,
        triggerType: 'manual',
        stepsSnapshotJson: '[]',
        triggeredByMemberId: zhangId,
      });
      await repo.finishRun(errId, {
        status: 'error',
        stepTotal: 2,
        stepPassed: 0,
        stepFailed: 0,
        errorText: '浏览器启动失败',
      });
      const errRow = await db.prisma.testRun.findUnique({
        where: { id: errId },
      });
      expect(errRow).toMatchObject({
        status: 'error',
        errorText: '浏览器启动失败',
      });
    });

    it('finishRun 状态守卫：已终态行重复收尾 no-op（first finish wins，T2 派工 minor 收口）', async () => {
      const caseId = await insertCentralCase('守卫用例');
      const { id } = await repo.createRun({
        centralCaseId: caseId,
        triggerType: 'manual',
        stepsSnapshotJson: '[]',
        triggeredByMemberId: zhangId,
      });
      await repo.finishRun(id, {
        status: 'passed',
        stepTotal: 2,
        stepPassed: 2,
        stepFailed: 0,
      });
      const first = await db.prisma.testRun.findUnique({ where: { id } });
      expect(first!.finishedAt).toBeInstanceOf(Date);
      // 二次收尾（竞态/清理路径误触）：running 前置守卫拦下——终态/计数/
      // finishedAt/errorText 均不被覆写
      await repo.finishRun(id, {
        status: 'failed',
        stepTotal: 9,
        stepPassed: 0,
        stepFailed: 9,
        errorText: '迟到的收尾',
      });
      const row = await db.prisma.testRun.findUnique({ where: { id } });
      expect(row).toMatchObject({
        status: 'passed',
        stepTotal: 2,
        stepPassed: 2,
        stepFailed: 0,
        errorText: null,
      });
      expect(row!.finishedAt).toEqual(first!.finishedAt);
    });
  });

  describe('appendStep（步骤结果顺序行）', () => {
    it('逐步落行，runId 直存，nullable 字段缺省 null', async () => {
      const caseId = await insertCentralCase('步骤用例');
      const { id: runId } = await repo.createRun({
        centralCaseId: caseId,
        triggerType: 'manual',
        stepsSnapshotJson: '[]',
        triggeredByMemberId: zhangId,
      });
      await repo.appendStep(runId, {
        stepIndex: 0,
        stepTitle: '打开登录页',
        status: 'passed',
        durationMs: 120,
      });
      await repo.appendStep(runId, {
        stepIndex: 1,
        stepTitle: '断言欢迎语',
        status: 'failed',
        errorClass: 'assert',
        errorText: '期望「欢迎」实得「请登录」',
        screenshotRelPath: 'uitest/runs/x/step-1.png',
        diffImageRelPath: 'uitest/runs/x/step-1-diff.png',
        durationMs: 45,
      });
      const rows = await db.prisma.testStepResult.findMany({
        where: { runId },
        orderBy: { stepIndex: 'asc' },
      });
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({
        runId,
        stepIndex: 0,
        stepTitle: '打开登录页',
        status: 'passed',
        errorClass: null,
        errorText: null,
        screenshotRelPath: null,
        diffImageRelPath: null,
        durationMs: 120,
      });
      expect(rows[0].id).toBeTruthy();
      expect(rows[1]).toMatchObject({
        runId,
        stepIndex: 1,
        stepTitle: '断言欢迎语',
        status: 'failed',
        errorClass: 'assert',
        errorText: '期望「欢迎」实得「请登录」',
        screenshotRelPath: 'uitest/runs/x/step-1.png',
        diffImageRelPath: 'uitest/runs/x/step-1-diff.png',
        durationMs: 45,
      });
    });
  });

  describe('listRuns（过滤 + 倒序 + displayName + limit）', () => {
    it('centralCaseId 过滤 + startedAt 倒序 + displayName 批量取回 + limit', async () => {
      const caseA = await insertCentralCase('列表A');
      const caseB = await insertCentralCase('列表B');
      // A：三条（张/李/已消失成员），B：一条——过滤面隔离锚
      const a1 = await repo.createRun({
        centralCaseId: caseA,
        triggerType: 'manual',
        stepsSnapshotJson: '[]',
        triggeredByMemberId: zhangId,
      });
      const a2 = await repo.createRun({
        centralCaseId: caseA,
        triggerType: 'schedule',
        stepsSnapshotJson: '[]',
        triggeredByMemberId: liId,
      });
      const a3 = await repo.createRun({
        centralCaseId: caseA,
        triggerType: 'manual',
        stepsSnapshotJson: '[]',
        triggeredByMemberId: 'gone-member', // 硬删兜底文案锚
      });
      const b1 = await repo.createRun({
        centralCaseId: caseB,
        triggerType: 'manual',
        stepsSnapshotJson: '[]',
        triggeredByMemberId: zhangId,
      });
      // 倒序确定性锚：a1 < a2 < a3（最新在前）
      const base = Date.now() - 10 * 60 * 1000;
      await pinStartedAt(a1.id, new Date(base));
      await pinStartedAt(a2.id, new Date(base + 1000));
      await pinStartedAt(a3.id, new Date(base + 2000));

      const listA = await repo.listRuns(caseA);
      expect(listA.map((r) => r.id)).toEqual([a3.id, a2.id, a1.id]);
      expect(listA.map((r) => r.triggeredBy)).toEqual([
        REMOVED_MEMBER_NAME, // 成员硬删后 displayName 兜底（R55 显示面）
        '李茜',
        '张丰',
      ]);
      expect(listA[2]).toMatchObject({
        centralCaseId: caseA,
        triggerType: 'manual',
        status: 'running',
        stepTotal: 0,
        stepPassed: 0,
        stepFailed: 0,
        automationRunId: null,
      });

      const listB = await repo.listRuns(caseB);
      expect(listB.map((r) => r.id)).toEqual([b1.id]);

      // limit：取最新 N 条
      const top2 = await repo.listRuns(caseA, 2);
      expect(top2.map((r) => r.id)).toEqual([a3.id, a2.id]);
    });
  });

  describe('getRun（聚合）', () => {
    it('摘要 + stepsSnapshotJson + 步骤行升序；未知 id → null', async () => {
      const caseId = await insertCentralCase('详情用例');
      const { id } = await repo.createRun({
        centralCaseId: caseId,
        triggerType: 'manual',
        stepsSnapshotJson: JSON.stringify([{ act: 'goto', url: '/' }]),
        triggeredByMemberId: liId,
      });
      await repo.appendStep(id, {
        stepIndex: 0,
        stepTitle: '打开首页',
        status: 'passed',
        durationMs: 80,
      });
      await repo.appendStep(id, {
        stepIndex: 1,
        stepTitle: '点击登录',
        status: 'error',
        errorClass: 'infra',
        errorText: '元素不可见',
      });
      await repo.finishRun(id, {
        status: 'failed',
        stepTotal: 2,
        stepPassed: 1,
        stepFailed: 1,
      });
      const detail = await repo.getRun(id);
      expect(detail).not.toBeNull();
      expect(detail!.id).toBe(id);
      expect(detail).toMatchObject({
        centralCaseId: caseId,
        status: 'failed',
        stepTotal: 2,
        stepPassed: 1,
        stepFailed: 1,
        triggeredBy: '李茜',
        finishedAt: expect.any(Date) as Date,
      });
      expect(detail!.stepsSnapshotJson).toBe(
        JSON.stringify([{ act: 'goto', url: '/' }]),
      );
      expect(detail!.steps.map((s) => s.stepIndex)).toEqual([0, 1]);
      expect(detail!.steps[1]).toMatchObject({
        runId: id,
        status: 'error',
        errorClass: 'infra',
        errorText: '元素不可见',
      });
      expect(await repo.getRun('no-such-run')).toBeNull();
    });

    it('次锚（裁定 9 顺手收）：同 stepIndex 行按 id 升序（主锚同值时序稳定）', async () => {
      const caseId = await insertCentralCase('次锚用例');
      const { id } = await repo.createRun({
        centralCaseId: caseId,
        triggerType: 'manual',
        stepsSnapshotJson: '[]',
        triggeredByMemberId: liId,
      });
      // 主锚同值两行（uuid 词法序与落行先后无关——次锚收口前顺序未定义）
      await repo.appendStep(id, {
        stepIndex: 1,
        stepTitle: '同锚先落',
        status: 'passed',
      });
      await repo.appendStep(id, {
        stepIndex: 1,
        stepTitle: '同锚后落',
        status: 'failed',
      });
      const sameIndex = await db.prisma.testStepResult.findMany({
        where: { runId: id, stepIndex: 1 },
        orderBy: { id: 'asc' },
      });
      expect(sameIndex).toHaveLength(2);
      const detail = await repo.getRun(id);
      expect(detail!.steps.map((s) => s.stepTitle)).toEqual(
        sameIndex.map((row) => row.stepTitle),
      );
    });
  });

  describe('failStaleRunning（启动扫行，Review Focus 3 数据面）', () => {
    it('running → error+reason+finishedAt；passed/error 终态不动', async () => {
      // 前序用例遗留的 running 行同在扫行面（全局扫非按 case）——先数清场
      const staleBefore = await db.prisma.testRun.count({
        where: { status: 'running' },
      });
      const passed = await repo.createRun({
        centralCaseId: await insertCentralCase('扫行-过'),
        triggerType: 'manual',
        stepsSnapshotJson: '[]',
        triggeredByMemberId: zhangId,
      });
      await repo.finishRun(passed.id, {
        status: 'passed',
        stepTotal: 1,
        stepPassed: 1,
        stepFailed: 0,
      });
      const errored = await repo.createRun({
        centralCaseId: await insertCentralCase('扫行-错'),
        triggerType: 'manual',
        stepsSnapshotJson: '[]',
        triggeredByMemberId: zhangId,
      });
      await repo.finishRun(errored.id, {
        status: 'error',
        stepTotal: 0,
        stepPassed: 0,
        stepFailed: 0,
        errorText: 'boom',
      });
      const stale1 = await repo.createRun({
        centralCaseId: await insertCentralCase('扫行-残1'),
        triggerType: 'manual',
        stepsSnapshotJson: '[]',
        triggeredByMemberId: zhangId,
      });
      const stale2 = await repo.createRun({
        centralCaseId: await insertCentralCase('扫行-残2'),
        triggerType: 'schedule',
        stepsSnapshotJson: '[]',
        triggeredByMemberId: liId,
      });

      const swept = await repo.failStaleRunning('进程重启中断');
      expect(swept).toBe(staleBefore + 2);

      for (const id of [stale1.id, stale2.id]) {
        const row = await db.prisma.testRun.findUnique({ where: { id } });
        expect(row).toMatchObject({
          status: 'error',
          errorText: '进程重启中断',
        });
        expect(row!.finishedAt).toBeInstanceOf(Date);
      }
      // 终态行不被扫：passed 保持原样，error 保持原 errorText
      const passedRow = await db.prisma.testRun.findUnique({
        where: { id: passed.id },
      });
      expect(passedRow).toMatchObject({ status: 'passed', errorText: null });
      const erroredRow = await db.prisma.testRun.findUnique({
        where: { id: errored.id },
      });
      expect(erroredRow).toMatchObject({ status: 'error', errorText: 'boom' });
    });
  });

  describe('flakeSummaries（工程版批 6 EN15——近窗终态聚合，桌面 repo 同构）', () => {
    /** 落一条终态 run 并钉 startedAt（窗口序确定性锚） */
    async function seedRun(
      caseId: string,
      status: 'passed' | 'failed' | 'error',
      startedAt: Date,
    ): Promise<string> {
      const { id } = await repo.createRun({
        centralCaseId: caseId,
        triggerType: 'manual',
        stepsSnapshotJson: '[]',
        triggeredByMemberId: zhangId,
      });
      await repo.finishRun(id, {
        status,
        stepTotal: 0,
        stepPassed: 0,
        stepFailed: 0,
      });
      await pinStartedAt(id, startedAt);
      return id;
    }

    it('近 FLAKE_WINDOW 终态窗口：混态 flaky、error 只占窗不进分子分母、running 整行排除、窗口外不参与；零 run → 零值行', async () => {
      const caseA = await insertCentralCase('抖动A');
      const caseB = await insertCentralCase('抖动B'); // 零 run（零值行锚）
      // caseA 从旧到新 12 条终态：最旧 2 条（1 passed/1 failed）窗口外；
      // 最新 10 条窗口内 = 5 passed + 3 failed + 2 error
      const plan = [
        'passed',
        'failed', // —— 窗口外 ——
        'error',
        'error',
        'failed',
        'failed',
        'failed',
        'passed',
        'passed',
        'passed',
        'passed',
        'passed', // —— 窗口内（新 10 条）——
      ] as const;
      const base = Date.now() - 60 * 60 * 1000;
      for (let i = 0; i < plan.length; i++) {
        await seedRun(caseA, plan[i], new Date(base + i * 1000));
      }
      // running 行（最新——查询面整行排除，不占窗）
      const running = await repo.createRun({
        centralCaseId: caseA,
        triggerType: 'manual',
        stepsSnapshotJson: '[]',
        triggeredByMemberId: zhangId,
      });
      await pinStartedAt(running.id, new Date(base + 20 * 1000));

      const map = await repo.flakeSummaries([caseA, caseB]);
      expect(map.get(caseA)).toEqual({
        flaky: true,
        failedCount: 3,
        passedCount: 5,
        total: 8,
        flakeRate: 3 / 8,
      });
      expect(map.get(caseB)).toEqual({
        flaky: false,
        failedCount: 0,
        passedCount: 0,
        total: 0,
        flakeRate: null,
      });
    });

    it('请求键全量落 Map（零行 id 亦有零值项——与桌面 forEach set 同构）；全 error 近窗 → flakeRate null（error 不进分母）', async () => {
      const caseErr = await insertCentralCase('全错用例');
      const base = Date.now() - 60 * 60 * 1000;
      await seedRun(caseErr, 'error', new Date(base));
      await seedRun(caseErr, 'error', new Date(base + 1000));
      const map = await repo.flakeSummaries([caseErr, 'no-such-case']);
      expect(map.size).toBe(2);
      expect(map.get(caseErr)).toEqual({
        flaky: false,
        failedCount: 0,
        passedCount: 0,
        total: 0,
        flakeRate: null,
      });
      expect(map.get('no-such-case')).toEqual({
        flaky: false,
        failedCount: 0,
        passedCount: 0,
        total: 0,
        flakeRate: null,
      });
    });
  });

  describe('迁移双方言列一致核对（15_uitest_run）', () => {
    it('两方言 CREATE 列集与 ALTER 列逐一相等，且列面钉死 spec §3', () => {
      const sqlite = readFileSync(migrationSql(''), 'utf8');
      const pg = readFileSync(migrationSql('pg'), 'utf8');
      for (const table of ['TestRun', 'TestStepResult']) {
        expect(createColumnsOf(pg, table)).toEqual(
          createColumnsOf(sqlite, table),
        );
      }
      expect(alterColumnsOf(pg)).toEqual(alterColumnsOf(sqlite));
      // 列面钉死：TestRun/TestStepResult 恰为 spec §3 列序
      expect(createColumnsOf(sqlite, 'TestRun')).toEqual([
        'id',
        'centralCaseId',
        'triggerType',
        'status',
        'stepTotal',
        'stepPassed',
        'stepFailed',
        'stepsSnapshotJson',
        'triggeredByMemberId',
        'automationRunId',
        'startedAt',
        'finishedAt',
        'errorText',
      ]);
      expect(createColumnsOf(sqlite, 'TestStepResult')).toEqual([
        'id',
        'runId',
        'stepIndex',
        'stepTitle',
        'status',
        'errorClass',
        'errorText',
        'screenshotRelPath',
        'diffImageRelPath',
        'durationMs',
      ]);
      // 调度挂接列：automationTask 两列 + automationRun 一列
      expect(alterColumnsOf(sqlite)).toEqual([
        'automationTask.uitestTargetJson',
        'automationTask.createdByMemberId',
        'automationRun.uitestResultJson',
      ]);
    });
  });
});
