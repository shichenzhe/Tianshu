// 会话记录（transcript）无头端接线（TR 批，spec 2026-12-19 §4.7 裁定 A9）：
// 真临时库 + scripted 假模型驱动 ChatRunnerService 全链——锚定接线点与落盘
// 行序：run 回合（meta → user → turn_start → assistant → turn_end）、
// regenerate / editAndResend 的显式 truncate（编辑重发 rev 2 重录）、compact
// 每次成功压缩一条 compact_boundary（manual）、SessionRepository.delete /
// WorkspaceService.delete
// 删文件、启动清扫孤儿（onModuleInit / sweepOrphans 两面）、回合起止三角
// （turn_start.kind 四值 / 预检段与 try 体内逃逸的 interrupted 带文案 /
// turnInterrupted 对开着的回合）、删尾覆盖压缩点即清压缩态（台账 P2-17，
// spec 2027-01-01-p2-debt-batch1-design PD1——删行与清态同一事务的回滚用
// SQLite 触发器钉）。
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path, { join } from 'node:path';
import { Logger } from '@nestjs/common';
import {
  parseTranscriptText,
  TRANSCRIPT_MESSAGE_SELECT,
  type CompactBoundaryRecord,
  type TurnEndRecord,
} from '@tianshu/core/dist/session-transcript';
import { ChatRunnerService, runChatStream } from 'src/core/chat-runner.service';
import { SessionTranscriptService } from 'src/core/session-transcript.service';
import {
  chatThreadId,
  closeCheckpointStore,
  getCheckpointSaver,
} from 'src/core/graph/checkpoint-store';
import {
  installGraphExecutorRuntime,
  resetGraphExecutorRuntime,
} from 'src/core/graph/executor-runtime';
import { SessionRepository } from 'src/modules/session/session.repository';
import { WorkspaceService } from 'src/modules/workspace/workspace.service';
import { EventBusService } from 'src/commons/event-bus/event-bus.service';
import {
  ScriptedChatModel,
  type StepScript,
} from '../helpers/scripted-chat-model';
import { createTestDb, type TestDb } from '../support/test-db';
import { waitFor } from '../support/wait-for';
import {
  appendCompactableHistory,
  makeDirs,
  seedSession,
  type TestDirs,
} from '../support/chat-fixture';

const say = (delta: string): StepScript => ({
  steps: [{ kind: 'text', delta }],
});

/** 首步即溢出的脚本步（CH15）：零可见块后上游抛溢出错误（Anthropic 形态） */
const overflowTurn = (): StepScript => ({
  steps: [],
  error: Object.assign(
    new Error('prompt is too long: 215001 tokens > 200000 maximum'),
    { status: 400 },
  ),
});

describe('会话记录无头端接线', () => {
  let db: TestDb;
  let dirs: TestDirs;

  beforeAll(async () => {
    db = await createTestDb();
    dirs = makeDirs('tianshu-transcript-');
  }, 120_000);

  afterAll(async () => {
    await db.cleanup();
    dirs.cleanup();
  });

  const fileOf = (sessionId: number): string =>
    path.join(dirs.dataRoot, 'transcripts', `${sessionId}.jsonl`);
  const recordsOf = (sessionId: number) =>
    parseTranscriptText(readFileSync(fileOf(sessionId), 'utf8')).records;
  const typesOf = (sessionId: number) =>
    recordsOf(sessionId).map((record) => record.type);
  const kindsOf = (sessionId: number): string[] =>
    recordsOf(sessionId)
      .filter((record) => record.type === 'turn_start')
      .map((record) => (record as { kind: string }).kind);

  /** 直落一份「daysAgo 天前最后写入」的记录文件（保留期以文件 mtime 为时钟）；
   *  目录兜底创建——单独过滤跑保留期用例时 transcripts/ 可能尚未建 */
  const putAgedFile = (sessionId: number, daysAgo: number): void => {
    const file = fileOf(sessionId);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, '');
    const at = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
    utimesSync(file, at, at);
  };

  // RM 终审修复（Minor 10）：保留期两用例原先靠末尾 rmSync 清场——断言失败
  // 中断会把文件泄漏给共享目录的后续用例，换成 describe 级清场；RM 清偿批
  // 任务 2（d）与修复轮 1：清扫会删的文件（301 / 311 / 321 / 322）也纳入——
  // 正常路径由用例内清扫删除，断言失败中断或清扫未删时同样会泄漏给后续用例
  afterEach(() => {
    for (const id of [999_301, 999_302, 999_311, 999_312, 999_321, 999_322]) {
      rmSync(fileOf(id), { force: true });
    }
  });

  function makeTranscriptRunner(scripts: StepScript[]): {
    runner: ChatRunnerService;
    transcripts: SessionTranscriptService;
    /** 脚本模型（seenInputs：每次调用收到的消息——模型输入断言用） */
    model: ScriptedChatModel;
  } {
    const model = new ScriptedChatModel(scripts);
    const transcripts = new SessionTranscriptService(db.prisma, {
      dataRoot: dirs.dataRoot,
      appVersion: 'test',
    });
    const runner = new ChatRunnerService(
      db.prisma,
      {
        modelFactory: () => model,
        config: () => ({
          dataRoot: dirs.dataRoot,
          allowDangerousTools: false,
          deleteProtection: true,
          accessMode: 'default',
        }),
      },
      transcripts,
    );
    return { runner, transcripts, model };
  }

  it('run 一轮：文件在位，行序 meta → user → turn_start → assistant → turn_end', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner, transcripts } = makeTranscriptRunner([say('你好')]);
    const touchSpy = jest.spyOn(transcripts, 'touch');
    await runner.run({ sessionId: session.id, content: '打个招呼' });
    expect(existsSync(fileOf(session.id))).toBe(true);
    expect(typesOf(session.id)).toEqual([
      'session_meta',
      'user',
      'turn_start',
      'assistant',
      'turn_end',
    ]);
    const end = recordsOf(session.id)[4] as {
      status: string;
      durationMs?: number;
      assistantMessageId?: number;
    };
    expect(end.status).toBe('completed');
    expect(end.durationMs).toBeGreaterThanOrEqual(0);
    // 挂账清偿批 2（P3-170 (3)）：turn_end 带 assistantMessageId——对齐桌面，
    // 等于该回合落库 assistant 行的 id
    const rows = await db.prisma.messageRecord.findMany({
      where: { sessionId: session.id },
      select: { id: true, role: true },
    });
    const assistant = rows.find((row) => row.role === 'assistant');
    expect(end.assistantMessageId).toBe(assistant?.id);
    // appendMessage 接线点：user + assistant 两次落库各触发一次 touch
    expect(touchSpy).toHaveBeenCalledTimes(2);
    expect(touchSpy).toHaveBeenNthCalledWith(1, session.id);
    expect(touchSpy).toHaveBeenNthCalledWith(2, session.id);
  }, 15000);

  // 挂账清偿批 2 修复轮（Minor 7b）：无 assistant 行的回合——「零输出且无
  // 错误码」在引擎里不存在（零输出会被 LangGraph 判 "Received empty
  // response" 错误 → errorCode 在场 → 照常落 assistant 行，见下一条用例）；
  // 真正不落 assistant 行的是预检段 / try 体内逃逸的 interrupted 轮，断言
  // 附在下面两个既有用例
  it('run 错误轮（零文本 + 模型抛错）：errorCode 在场 → assistant 行落库，turn_end 带 assistantMessageId', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner } = makeTranscriptRunner([
      { steps: [], error: new Error('MIDSTREAM_CRASH') },
    ]);
    await runner.run({ sessionId: session.id, content: '问' });
    const assistants = await db.prisma.messageRecord.findMany({
      where: { sessionId: session.id, role: 'assistant' },
      select: { id: true, error: true },
    });
    expect(assistants).toHaveLength(1);
    expect(assistants[0].error).toContain('MIDSTREAM_CRASH');
    const end = recordsOf(session.id).at(-1) as {
      status: string;
      assistantMessageId?: number;
    };
    expect(end.status).toBe('error');
    expect(end.assistantMessageId).toBe(assistants[0].id);
  }, 15000);

  it('regenerate：显式 truncate 留痕（旧回答保留在记录里）后重跑', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner } = makeTranscriptRunner([say('第一版'), say('第二版')]);
    await runner.run({ sessionId: session.id, content: '问题' });
    const rows = await db.prisma.messageRecord.findMany({
      where: { sessionId: session.id },
      orderBy: { id: 'asc' },
      select: { id: true, role: true },
    });
    await runner.regenerate({ sessionId: session.id });
    expect(typesOf(session.id)).toEqual([
      'session_meta',
      'user',
      'turn_start',
      'assistant',
      'turn_end',
      'truncate',
      'turn_start',
      'assistant',
      'turn_end',
    ]);
    const truncate = recordsOf(session.id)[5] as {
      reason: string;
      deletedMessageIds: number[];
      keepUpToMessageId: number | null;
    };
    // toMatchObject：记录行恒带信封字段（uuid/timestamp/sessionId/…），只锚三业务字段
    expect(truncate).toMatchObject({
      reason: 'regenerate',
      deletedMessageIds: [rows[1].id],
      keepUpToMessageId: rows[0].id,
    });
    expect(kindsOf(session.id)).toEqual(['send', 'regenerate']);
  }, 15000);

  it('editAndResend：显式 truncate + 改写的 user 行以 rev 2 重录', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner } = makeTranscriptRunner([say('旧答'), say('新答')]);
    await runner.run({ sessionId: session.id, content: '旧问' });
    const user = await db.prisma.messageRecord.findFirstOrThrow({
      where: { sessionId: session.id, role: 'user' },
      select: { id: true },
    });
    await runner.editAndResend({
      sessionId: session.id,
      messageId: user.id,
      content: '新问',
    });
    expect(typesOf(session.id).slice(4)).toEqual([
      'turn_end',
      'truncate',
      'user',
      'turn_start',
      'assistant',
      'turn_end',
    ]);
    const rewritten = recordsOf(session.id)[6] as {
      messageId: number;
      rev?: number;
    };
    expect(rewritten).toMatchObject({ messageId: user.id, rev: 2 });
    expect(kindsOf(session.id)).toEqual(['send', 'editResend']);
  }, 15000);

  /** 会话行上与压缩态有关的四列（清态断言用） */
  const compactionStateOf = async (sessionId: number) => {
    const row = await db.prisma.sessionRecord.findUniqueOrThrow({
      where: { id: sessionId },
    });
    return {
      summary: row.summary,
      compactedUpToId: row.compactedUpToId,
      compactedKeptFromId: row.compactedKeptFromId,
      compactedKeptToId: row.compactedKeptToId,
    };
  };

  /** 记录文件里的压缩边界条数（「恰新增一条 / 不新增」断言用） */
  const boundaryCountOf = (sessionId: number): number =>
    recordsOf(sessionId).filter((record) => record.type === 'compact_boundary')
      .length;

  /** 最后一条 truncate 记录行（行协议只有 reason / keepUpToMessageId /
   *  deletedMessageIds + 信封——compactTrigger 是门面入参、不在记录行上） */
  const lastTruncateOf = (sessionId: number): { reason: string } =>
    recordsOf(sessionId)
      .filter((record) => record.type === 'truncate')
      .at(-1) as { reason: string };

  /** 最后一条压缩边界 */
  const lastBoundaryOf = (sessionId: number): CompactBoundaryRecord =>
    recordsOf(sessionId)
      .filter((record) => record.type === 'compact_boundary')
      .at(-1) as CompactBoundaryRecord;

  /** 会话全部消息行（整行，id 升序）——事务回滚断言用：逐行相等即「条数与
   *  内容都没变」 */
  const rowsOf = async (sessionId: number) =>
    db.prisma.messageRecord.findMany({
      where: { sessionId },
      orderBy: { id: 'asc' },
    });

  /** 压出压缩态的准备段（删尾清态各用例同形）：造会话 + runner（脚本模型）→
   *  落可压缩历史 → 手动压缩一次 → touch 冲刷屏障 → 取证前置：压缩态四列
   *  在场（含保留窗口两端——否则末尾的 null 断言恒真）、恰一条 manual 边界。
   *  返回各用例断言要用的基线（compacted / boundariesBefore） */
  async function seedCompactedSession(scripts: StepScript[]) {
    const { session } = await seedSession(db, dirs);
    const made = makeTranscriptRunner(scripts);
    const history = await appendCompactableHistory(db, session.id);
    await made.runner.compact({ sessionId: session.id });
    // touch 为同会话尾链冲刷屏障（recordCompact 是 fire-and-forget，读文件前
    // 须等其落盘）
    await made.transcripts.touch(session.id);
    const compacted = await compactionStateOf(session.id);
    const boundariesBefore = boundaryCountOf(session.id);
    expect(compacted.summary).toContain('摘要正文');
    expect(compacted.compactedUpToId).not.toBeNull();
    expect(compacted.compactedKeptFromId).not.toBeNull();
    expect(compacted.compactedKeptToId).not.toBeNull();
    expect(boundariesBefore).toBe(1);
    return { session, history, ...made, compacted, boundariesBefore };
  }
  type SeededCompacted = Awaited<ReturnType<typeof seedCompactedSession>>;

  /** PD1-3 行为钉的 SQLite 触发器（整批终审修复 A1）：会话行的 compactedUpToId
   *  从非空改成空即 ABORT——只有清压缩态那条 UPDATE（PD1-2 四列一起置空）会
   *  走到；表名见 prisma/schema.prisma 的 @@map("session")。建 / 撤成对，
   *  用例里 try / finally */
  const CLEAR_BLOCK_TRIGGER = 'block_clear_compaction';
  const blockCompactionClear = (): Promise<number> =>
    db.prisma.$executeRawUnsafe(`
      CREATE TRIGGER ${CLEAR_BLOCK_TRIGGER}
      BEFORE UPDATE OF compactedUpToId ON session
      WHEN OLD.compactedUpToId IS NOT NULL AND NEW.compactedUpToId IS NULL
      BEGIN SELECT RAISE(ABORT, 'blocked'); END
    `);
  const unblockCompactionClear = (): Promise<number> =>
    db.prisma.$executeRawUnsafe(
      `DROP TRIGGER IF EXISTS ${CLEAR_BLOCK_TRIGGER}`,
    );

  /** 跑 act、断言它拒绝且错误来自拦清态的触发器：Prisma 把 SQLite 触发器的
   *  RAISE(ABORT) 归成约束违例 P2003、原文 'blocked' 不透出——按错误码与出错
   *  的语句认（本夹具里会话行这条 UPDATE 只有触发器拦得住：表上没有外键、这
   *  四列上没有约束） */
  async function expectRejectedByClearTrigger(
    act: () => Promise<void>,
  ): Promise<void> {
    const error = await act().then(
      () => {
        throw new Error('清态被触发器拦下时删尾应当拒绝');
      },
      (e: unknown) => e,
    );
    expect(error).toMatchObject({
      name: 'PrismaClientKnownRequestError',
      code: 'P2003',
      meta: { modelName: 'SessionRecord' },
    });
    expect((error as Error).message).toContain('sessionRecord.update');
  }

  /** 「什么都没变」的断言（PD1-3 两条用例共用）：消息行逐行相等（条数与
   *  内容）、四列原样、留痕不发——门面零调用、记录文件里没有 truncate 行、
   *  压缩边界不新增 */
  async function expectTailTruncateRolledBack(
    seeded: SeededCompacted,
    rowsBefore: Awaited<ReturnType<typeof rowsOf>>,
    truncateSpy: jest.SpyInstance,
  ): Promise<void> {
    const { session, transcripts, compacted, boundariesBefore } = seeded;
    expect(await rowsOf(session.id)).toEqual(rowsBefore);
    expect(await compactionStateOf(session.id)).toEqual(compacted);
    expect(truncateSpy).not.toHaveBeenCalled();
    await transcripts.touch(session.id);
    expect(typesOf(session.id)).not.toContain('truncate');
    expect(boundaryCountOf(session.id)).toBe(boundariesBefore);
  }

  /** 在「清压缩态的 UPDATE 被触发器拦下」的条件下跑一次删尾（regenerate /
   *  editAndResend 两条 PD1-3 用例共用）：拒绝且错误来自触发器 → 什么都没变
   *  → finally 撤触发器 */
  async function expectClearFailureRollsBack(
    seeded: SeededCompacted,
    rowsBefore: Awaited<ReturnType<typeof rowsOf>>,
    act: () => Promise<void>,
  ): Promise<void> {
    const truncateSpy = jest.spyOn(seeded.transcripts, 'recordTruncate');
    await blockCompactionClear();
    try {
      await expectRejectedByClearTrigger(act);
      await expectTailTruncateRolledBack(seeded, rowsBefore, truncateSpy);
    } finally {
      await unblockCompactionClear();
    }
  }

  it('regenerate：删尾覆盖压缩点 → 压缩态四列清空、truncate 带 compactTrigger clear、落 compact_boundary(clear)', async () => {
    const { session, history, runner, transcripts, model, boundariesBefore } =
      await seedCompactedSession([say('摘要正文'), say('重跑的回答')]);
    // compactTrigger 是 recordTruncate 的入参（只给同一次同步落下的压缩边界标
    // trigger），truncate 记录行本身不带这一键——在门面入参上取证（桌面
    // chat-truncate-transcript.test 同款）
    const truncateSpy = jest.spyOn(transcripts, 'recordTruncate');

    // 从压缩点之前的一条 assistant 行起重生成——被删的尾部连摘要行一起删掉
    await runner.regenerate({
      sessionId: session.id,
      messageId: history[1].id,
    });
    await transcripts.touch(session.id);

    expect(await compactionStateOf(session.id)).toEqual({
      summary: null,
      compactedUpToId: null,
      compactedKeptFromId: null,
      compactedKeptToId: null,
    });
    // P2-17 的用户可见症状：重跑那一轮的模型历史拿回压缩点之前的原文、不再
    // 只剩摘要（消息内容按 JSON 文本化后找子串——字符串内容与块数组两种形态
    // 都能查）。模型恰两次调用：seenInputs[0] 是压缩的摘要轮（专用请求）、
    // [1] 是这次重跑——长度先钉住，下标才是显式耦合
    expect(model.seenInputs).toHaveLength(2);
    const rerunInput = model.seenInputs[1].map((message) =>
      JSON.stringify(message.content),
    );
    expect(rerunInput.some((text) => text.includes('早期的问题'))).toBe(true);
    expect(rerunInput.some((text) => text.includes('摘要正文'))).toBe(false);
    expect(truncateSpy).toHaveBeenCalledWith(
      session.id,
      expect.objectContaining({
        reason: 'regenerate',
        compactTrigger: 'clear',
      }),
    );
    expect(lastTruncateOf(session.id).reason).toBe('regenerate');
    expect(lastBoundaryOf(session.id)).toMatchObject({ trigger: 'clear' });
    // 恰新增一条：带 clear 的同步与紧随的 recordCompact 只落一条边界（按状态
    // 差分幂等）
    expect(boundaryCountOf(session.id)).toBe(boundariesBefore + 1);
  }, 15000);

  it('editAndResend：删尾覆盖压缩点 → 压缩态四列清空、truncate 带 compactTrigger clear、落 compact_boundary(clear)', async () => {
    const { session, history, runner, transcripts, boundariesBefore } =
      await seedCompactedSession([say('摘要正文'), say('新答')]);
    // compactTrigger 在门面入参上取证（同上一条：truncate 记录行不带这一键）
    const truncateSpy = jest.spyOn(transcripts, 'recordTruncate');

    // 改写压缩点之前的 user 行——其后全部（含摘要行）被删
    await runner.editAndResend({
      sessionId: session.id,
      messageId: history[2].id,
      content: '改写后的问题',
    });
    await transcripts.touch(session.id);

    expect(await compactionStateOf(session.id)).toEqual({
      summary: null,
      compactedUpToId: null,
      compactedKeptFromId: null,
      compactedKeptToId: null,
    });
    expect(truncateSpy).toHaveBeenCalledWith(
      session.id,
      expect.objectContaining({
        reason: 'editAndResend',
        compactTrigger: 'clear',
      }),
    );
    expect(lastTruncateOf(session.id).reason).toBe('editAndResend');
    expect(lastBoundaryOf(session.id)).toMatchObject({ trigger: 'clear' });
    // 恰新增一条（同上一条）
    expect(boundaryCountOf(session.id)).toBe(boundariesBefore + 1);
  }, 15000);

  it('regenerate：删尾在压缩点之后 → 摘要与压缩点原样、truncate 不带 compactTrigger、不新增压缩边界', async () => {
    const { session, runner, transcripts, compacted, boundariesBefore } =
      await seedCompactedSession([
        say('摘要正文'),
        say('压缩后的回答'),
        say('重跑的回答'),
      ]);
    // 压缩之后再聊一轮——最后一次重新生成删的是这一轮的回答，不动摘要行
    await runner.run({ sessionId: session.id, content: '压缩后的问题' });
    // touch 为同会话尾链冲刷屏障（读文件前须等 fire-and-forget 的留痕落盘）
    await transcripts.touch(session.id);
    // 入参精确匹配（多出 compactTrigger 键即不等）：删的是最后一轮的回答、
    // 保留边界是它的 user 行
    const truncateSpy = jest.spyOn(transcripts, 'recordTruncate');
    const rowsBefore = await rowsOf(session.id);

    await runner.regenerate({ sessionId: session.id });
    await transcripts.touch(session.id);

    expect(await compactionStateOf(session.id)).toEqual(compacted);
    expect(truncateSpy).toHaveBeenCalledWith(session.id, {
      reason: 'regenerate',
      keepUpToMessageId: rowsBefore.filter((row) => row.role === 'user').at(-1)
        ?.id,
      deletedMessageIds: [rowsBefore.at(-1)?.id],
    });
    expect(lastTruncateOf(session.id).reason).toBe('regenerate');
    expect(boundaryCountOf(session.id)).toBe(boundariesBefore);
  }, 15000);

  it('editAndResend：删尾在压缩点之后 → 摘要与压缩点原样、truncate 入参不带 compactTrigger（精确匹配）、不新增压缩边界', async () => {
    const { session, runner, transcripts, compacted, boundariesBefore } =
      await seedCompactedSession([
        say('摘要正文'),
        say('压缩后的回答'),
        say('新答'),
      ]);
    // 压缩之后再聊一轮——编辑重发改写的是这一轮的 user 行（压缩点之后），
    // 只删它的回答，不动摘要行
    await runner.run({ sessionId: session.id, content: '压缩后的问题' });
    // touch 为同会话尾链冲刷屏障（读文件前须等 fire-and-forget 的留痕落盘）
    await transcripts.touch(session.id);
    const rowsBefore = await rowsOf(session.id);
    const user = rowsBefore.filter((row) => row.role === 'user').at(-1)!;
    // 入参精确匹配（多出 compactTrigger 键即不等）：保留边界与改写的都是这
    // 条 user 行
    const truncateSpy = jest.spyOn(transcripts, 'recordTruncate');

    await runner.editAndResend({
      sessionId: session.id,
      messageId: user.id,
      content: '改写后的问题',
    });
    await transcripts.touch(session.id);

    expect(await compactionStateOf(session.id)).toEqual(compacted);
    expect(truncateSpy).toHaveBeenCalledWith(session.id, {
      reason: 'editAndResend',
      keepUpToMessageId: user.id,
      deletedMessageIds: [rowsBefore.at(-1)?.id],
      rewrittenMessageId: user.id,
    });
    expect(lastTruncateOf(session.id).reason).toBe('editAndResend');
    expect(boundaryCountOf(session.id)).toBe(boundariesBefore);
  }, 15000);

  it('PD1-3 regenerate：清态失败（触发器拦下清压缩态的 UPDATE）→ 删行一并回滚：尾部行与四列原样、留痕不发；抛错后中止槽位释放', async () => {
    const seeded = await seedCompactedSession([
      say('摘要正文'),
      say('重跑的回答'),
    ]);
    const rowsBefore = await rowsOf(seeded.session.id);
    const regenerateFrom = () =>
      seeded.runner.regenerate({
        sessionId: seeded.session.id,
        messageId: seeded.history[1].id,
      });
    await expectClearFailureRollsBack(seeded, rowsBefore, regenerateFrom);
    // 抛错后中止槽位已释放：闸撤掉后同一 runner 的合法调用不被
    // CONCURRENT_REQUEST 拒掉
    await expect(regenerateFrom()).resolves.toBeUndefined();
  }, 15000);

  it('PD1-3 editAndResend：清态失败 → 改写 / 删行一并回滚：user 行 blocks 没变、尾部行与四列原样、留痕不发；抛错后中止槽位释放', async () => {
    const seeded = await seedCompactedSession([say('摘要正文'), say('新答')]);
    const target = seeded.history[2];
    const rowsBefore = await rowsOf(seeded.session.id);
    const rewriteTarget = () =>
      seeded.runner.editAndResend({
        sessionId: seeded.session.id,
        messageId: target.id,
        content: '改写后的问题',
      });
    await expectClearFailureRollsBack(seeded, rowsBefore, rewriteTarget);
    // rewritten 那一步与删行 / 清态在同一个事务里：改写的 user 行 blocks 连同
    // 被删的尾部一并回滚（整表逐行相等已盖住，这里点名这一行）
    expect(
      (await rowsOf(seeded.session.id)).find((row) => row.id === target.id)
        ?.blocks,
    ).toBe(target.blocks);
    // 抛错后中止槽位已释放（同上一条）
    await expect(rewriteTarget()).resolves.toBeUndefined();
  }, 15000);

  it('compact：每次成功压缩一条 compact_boundary（manual，带保留窗口两端）', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner, transcripts } = makeTranscriptRunner([
      say('摘要正文'),
      say('摘要正文二'),
    ]);
    // 压缩不再先清态（库里的压缩态成功前不动）——每轮成功压缩恰落一条
    // manual，两轮两条。前置段没有可摘要的内容就跳过（不落边界）：每轮压缩前
    // 各落「早期一轮超大 + 末轮短」两轮——早期轮待摘要。touch 为同会话尾链
    // 冲刷屏障（recordCompact 是 fire-and-forget，读文件前须等其落盘）
    const firstBatch = await appendCompactableHistory(db, session.id);
    await runner.compact({ sessionId: session.id });
    await transcripts.touch(session.id);
    const secondBatch = await appendCompactableHistory(db, session.id);
    await runner.compact({ sessionId: session.id });
    await transcripts.touch(session.id);
    const boundaries = recordsOf(session.id).filter(
      (record): record is CompactBoundaryRecord =>
        record.type === 'compact_boundary',
    );
    // 每条边界带那一轮保留窗口的两端：早期轮（首批 / 第二批的前两行）待摘要，
    // 窗口 = (早期答, 末轮答]
    expect(
      boundaries.map((record) => ({
        trigger: record.trigger,
        keptFromId: record.keptFromId,
        keptToId: record.keptToId,
      })),
    ).toEqual([
      {
        trigger: 'manual',
        keptFromId: firstBatch[1].id,
        keptToId: firstBatch[3].id,
      },
      {
        trigger: 'manual',
        keptFromId: secondBatch[1].id,
        keptToId: secondBatch[3].id,
      },
    ]);
    expect(typesOf(session.id).at(-1)).toBe('compact_boundary');
    expect(kindsOf(session.id)).toEqual(['compact', 'compact']);
  }, 15000);

  it('首步溢出恢复的回合留痕：send(error, CONTEXT_OVERFLOW) → compact → compact_boundary(auto) → regenerate', async () => {
    const { session } = await seedSession(db, dirs);
    const seeded = await appendCompactableHistory(db, session.id);
    const { runner, transcripts } = makeTranscriptRunner([
      overflowTurn(),
      say('摘要正文'),
      say('重跑后的回答'),
    ]);
    await runner.run({ sessionId: session.id, content: '这条消息放不下' });
    // touch 为同会话尾链冲刷屏障（recordCompact 与末次 appendMessage 的 touch
    // 都是 fire-and-forget，读文件前须等其落盘）
    await transcripts.touch(session.id);
    // 行序：文件建立时全量重录既有五行（两轮历史 + 用户这条消息）→ 暂挂轮
    // （turn_start → turn_end(error)，没有 assistant 行）→ 指令行 → 摘要轮 →
    // compact_boundary → 重跑轮
    expect(typesOf(session.id)).toEqual([
      'session_meta',
      'user',
      'assistant',
      'user',
      'assistant',
      'user',
      'turn_start',
      'turn_end',
      'user',
      'turn_start',
      'assistant',
      'turn_end',
      'compact_boundary',
      'turn_start',
      'assistant',
      'turn_end',
    ]);
    expect(kindsOf(session.id)).toEqual(['send', 'compact', 'regenerate']);
    // 暂挂轮照错误轮留痕：状态 error、带错误码与文案、没有 assistant 行 id；
    // 其余两轮正常完成
    const ends = recordsOf(session.id).filter(
      (record): record is TurnEndRecord => record.type === 'turn_end',
    );
    expect(ends.map((end) => end.status)).toEqual([
      'error',
      'completed',
      'completed',
    ]);
    expect(ends[0]).toMatchObject({
      status: 'error',
      errorCode: 'CONTEXT_OVERFLOW',
    });
    expect(ends[0].errorMessage).toContain('prompt is too long');
    expect(ends[0].assistantMessageId).toBeUndefined();
    // 边界记 auto（手动压缩是 manual）；保留窗口含用户这条消息（窗口上界）——
    // 用户行按落序：早期的问题 / 近期的问题 / 这条消息 / 自动压缩指令
    const rows = await db.prisma.messageRecord.findMany({
      where: { sessionId: session.id, role: 'user' },
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    const boundary = recordsOf(session.id).find(
      (record): record is CompactBoundaryRecord =>
        record.type === 'compact_boundary',
    );
    expect(boundary).toMatchObject({
      trigger: 'auto',
      keptFromId: seeded[1].id,
      keptToId: rows.at(-2)?.id,
    });
  }, 15000);

  it('首步溢出恢复失败的回合留痕：暂挂轮 turn_end(error) 在前，跑了摘要轮的记录与回滚墓碑居中，错误行以独立 assistant 记录落在 turn_end 之后', async () => {
    const { session } = await seedSession(db, dirs);
    await appendCompactableHistory(db, session.id);
    const { runner, transcripts } = makeTranscriptRunner([
      overflowTurn(),
      {
        steps: [{ kind: 'text', delta: '半截' }],
        error: new Error('SUMMARY_BROKEN'),
      },
    ]);
    await runner.run({ sessionId: session.id, content: '这条消息放不下' });
    // touch 为同会话尾链冲刷屏障（回滚对账、末次 appendMessage 的 touch 都是
    // fire-and-forget，读文件前须等其落盘）
    await transcripts.touch(session.id);
    // 行序：文件建立时全量重录既有五行 → 暂挂轮（turn_start → turn_end(error)，
    // 没有 assistant 行）→ 指令行 → 摘要轮（半截摘要行在回合内）→ 回滚删行的
    // 对账墓碑 → 暂挂轮 fail() 落的错误行。与普通错误轮「行在回合内」的形状
    // 不同：错误行是 turn_end 之后的独立 assistant 记录——不是投影器漏了回合
    const records = recordsOf(session.id);
    expect(typesOf(session.id)).toEqual([
      'session_meta',
      'user',
      'assistant',
      'user',
      'assistant',
      'user',
      'turn_start',
      'turn_end',
      'user',
      'turn_start',
      'assistant',
      'turn_end',
      'truncate',
      'assistant',
    ]);
    expect(kindsOf(session.id)).toEqual(['send', 'compact']);
    const ends = records.filter(
      (record): record is TurnEndRecord => record.type === 'turn_end',
    );
    // 暂挂轮照错误轮留痕（CONTEXT_OVERFLOW、没有 assistant 行 id）；摘要轮是
    // 模型出错的错误轮（错误码是上游错误的分类）
    expect(ends.map((end) => [end.status, end.errorCode])).toEqual([
      ['error', 'CONTEXT_OVERFLOW'],
      ['error', 'UNKNOWN'],
    ]);
    expect(ends[0].errorMessage).toContain('prompt is too long');
    expect(ends[0].assistantMessageId).toBeUndefined();
    // 回滚对账的墓碑：指令行与半截摘要行（两行的 messageId 取自它们各自的记录）
    const directive = records[8] as { messageId: number };
    const summary = records[10] as { messageId: number };
    expect(records[12]).toMatchObject({
      type: 'truncate',
      reason: 'reconcile',
      keepUpToMessageId: null,
      deletedMessageIds: [directive.messageId, summary.messageId],
    });
    // 错误行：独立 assistant 记录、带溢出文案、其后没有 turn_end
    const errorRow = records[13] as {
      type: string;
      error?: string;
      messageId: number;
    };
    expect(errorRow.type).toBe('assistant');
    expect(errorRow.error).toContain('prompt is too long');
    const errors = await db.prisma.messageRecord.findMany({
      where: { sessionId: session.id, role: 'assistant', error: { not: null } },
      select: { id: true },
    });
    expect(errors.map((row) => row.id)).toEqual([errorRow.messageId]);
  }, 15000);

  it('resumeTurn：turn_start.kind=resume（thread 复用探测轮）', async () => {
    const { session } = await seedSession(db, dirs);
    const checkpointsDir = mkdtempSync(
      join(tmpdir(), 'tianshu-transcript-cp-'),
    );
    // 真 checkpoint 运行时（session-resume.spec 同款装配面）：warm-up 落一个
    // thread 后经 ChatRunnerService.resumeTurn 复用之
    installGraphExecutorRuntime({
      checkpointsDbPath: () => join(checkpointsDir, 'checkpoints.db'),
    } as never);
    try {
      const warm = new ScriptedChatModel([say('warm')]);
      await runChatStream({
        model: warm,
        history: [
          {
            role: 'user',
            blocks: JSON.stringify([{ type: 'text', text: 'warm' }]),
          },
        ],
        params: {},
        checkpointer: getCheckpointSaver(),
        threadId: chatThreadId(session.id, 'live'),
      });
      const { runner } = makeTranscriptRunner([say('续答')]);
      await runner.resumeTurn(session.id, 'live', 1);
      expect(kindsOf(session.id)).toEqual(['resume']);
      expect(typesOf(session.id).at(-1)).toBe('turn_end');
    } finally {
      resetGraphExecutorRuntime();
      closeCheckpointStore();
      rmSync(checkpointsDir, { recursive: true, force: true });
    }
  }, 25000);

  it('预检段抛错：turn_start + turn_end(interrupted 带文案)，run 以原异常拒绝', async () => {
    const { session, model } = await seedSession(db, dirs);
    await db.prisma.model.delete({ where: { id: model.id } });
    const { runner } = makeTranscriptRunner([say('不该被调用')]);
    await expect(
      runner.run({ sessionId: session.id, content: '问' }),
    ).rejects.toThrow('MODEL_OR_PROVIDER_MISSING');
    expect(typesOf(session.id)).toEqual([
      'session_meta',
      'user',
      'turn_start',
      'turn_end',
    ]);
    const end = recordsOf(session.id)[3] as {
      status: string;
      errorMessage?: string;
      assistantMessageId?: number;
    };
    expect(end).toMatchObject({
      status: 'interrupted',
      errorMessage: 'MODEL_OR_PROVIDER_MISSING',
    });
    // 修复轮 Minor 7b：预检段抛错不经落库——无 assistant 行，
    // turn_end 不带 assistantMessageId 字段
    const preflightAssistants = await db.prisma.messageRecord.findMany({
      where: { sessionId: session.id, role: 'assistant' },
      select: { id: true },
    });
    expect(preflightAssistants).toEqual([]);
    expect('assistantMessageId' in end).toBe(false);
  }, 15000);

  it('try 体内逃逸：turn_end(interrupted) 带错误文案且原异常原样上抛', async () => {
    const { session } = await seedSession(db, dirs);
    const transcripts = new SessionTranscriptService(db.prisma, {
      dataRoot: dirs.dataRoot,
      appVersion: 'test',
    });
    const runner = new ChatRunnerService(
      db.prisma,
      {
        modelFactory: (): never => {
          throw new Error('FACTORY_BLOWN');
        },
        config: () => ({
          dataRoot: dirs.dataRoot,
          allowDangerousTools: false,
          deleteProtection: true,
          accessMode: 'default',
        }),
      },
      transcripts,
    );
    await expect(
      runner.run({ sessionId: session.id, content: '问' }),
    ).rejects.toThrow('FACTORY_BLOWN');
    // 恰一条 turn_end（turnEnd 已收尾 → 包装的 turnInterrupted no-op 不双记）
    expect(typesOf(session.id)).toEqual([
      'session_meta',
      'user',
      'turn_start',
      'turn_end',
    ]);
    const end = recordsOf(session.id)[3] as {
      status: string;
      errorMessage?: string;
      assistantMessageId?: number;
    };
    expect(end).toMatchObject({
      status: 'interrupted',
      errorMessage: 'FACTORY_BLOWN',
    });
    // 修复轮 Minor 7b：try 体内逃逸不落 assistant 行，
    // turn_end 不带 assistantMessageId 字段
    const escapedAssistants = await db.prisma.messageRecord.findMany({
      where: { sessionId: session.id, role: 'assistant' },
      select: { id: true },
    });
    expect(escapedAssistants).toEqual([]);
    expect('assistantMessageId' in end).toBe(false);
  }, 15000);

  it('turnHooks/turnInterrupted：开着的回合补记 turn_end(interrupted)', async () => {
    const { session } = await seedSession(db, dirs);
    const { transcripts } = makeTranscriptRunner([]);
    await transcripts.turnHooks().turnStart(session.id, {
      turnKey: 'manual-open',
      kind: 'send',
      resumed: false,
    });
    await transcripts.turnInterrupted(session.id, 'boom');
    expect(typesOf(session.id)).toEqual([
      'session_meta',
      'turn_start',
      'turn_end',
    ]);
    expect(recordsOf(session.id)[2]).toMatchObject({
      turnKey: 'manual-open',
      status: 'interrupted',
      errorMessage: 'boom',
    });
  }, 15000);

  it('删除会话即删文件；启动清扫删库里已无的会话文件', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner, transcripts } = makeTranscriptRunner([say('留痕')]);
    await runner.run({ sessionId: session.id, content: 'hello' });
    expect(existsSync(fileOf(session.id))).toBe(true);
    writeFileSync(fileOf(999_001), '');
    expect(await transcripts.sweepOrphans()).toBe(1);
    expect(existsSync(fileOf(999_001))).toBe(false);
    await new SessionRepository(db.prisma, transcripts).delete(session.id);
    // 清理链不阻塞删除返回（R96）——等会话尾链排空（remove 已入队在其前）
    await transcripts.touch(session.id);
    expect(existsSync(fileOf(session.id))).toBe(false);
  }, 15000);

  it('onModuleInit：启动清扫删孤儿（fire-and-forget 落定）', async () => {
    const { transcripts } = makeTranscriptRunner([]);
    writeFileSync(fileOf(999_101), '');
    transcripts.onModuleInit();
    // fire-and-forget：清扫经目录列举后才入各会话尾链，轮询等其落定
    await waitFor(() => {
      expect(existsSync(fileOf(999_101))).toBe(false);
    });
    transcripts.onModuleDestroy();
  }, 15000);

  // F6（终审修复波）：记录面是否生效可观测——启动清扫落定后记带目录与删除数的 info
  it('onModuleInit：清扫落定后记 info（记录目录路径 + 删除数）；清扫异常只记 warn 不抛', async () => {
    const { transcripts } = makeTranscriptRunner([]);
    writeFileSync(fileOf(999_201), '');
    writeFileSync(fileOf(999_202), '');
    const logSpy = jest.spyOn(Logger.prototype, 'log');
    const warnSpy = jest.spyOn(Logger.prototype, 'warn');
    try {
      transcripts.onModuleInit();
      // fire-and-forget：清扫经目录列举后才入各会话尾链；完成日志比文件删除晚一个
      // await——日志断言与删除落定放进同一个轮询（并行 worker 下曾偶发 0 次）
      await waitFor(() => {
        expect(existsSync(fileOf(999_201))).toBe(false);
        expect(existsSync(fileOf(999_202))).toBe(false);
        expect(logSpy).toHaveBeenCalledWith(
          `会话记录启动清扫完成：目录 ${path.join(dirs.dataRoot, 'transcripts')}，删除孤儿文件 2 个`,
        );
      });
      // 投影器 sweepOrphans 拒绝（生产不会发生——投影器自吞错）：只记 warn、不拒绝
      const inner = (
        transcripts as unknown as {
          projector: { sweepOrphans: () => Promise<number> };
        }
      ).projector;
      jest
        .spyOn(inner, 'sweepOrphans')
        .mockRejectedValueOnce(new Error('EACCES'));
      await expect(
        (
          transcripts as unknown as { sweepOnStartup: () => Promise<void> }
        ).sweepOnStartup(),
      ).resolves.toBeUndefined();
      expect(warnSpy).toHaveBeenCalledWith(
        `会话记录启动清扫失败：目录 ${path.join(dirs.dataRoot, 'transcripts')}（EACCES）`,
      );
      transcripts.onModuleDestroy();
    } finally {
      // 断言失败也不把 spy 泄漏给后续用例
      logSpy.mockRestore();
      warnSpy.mockRestore();
    }
  }, 15000);

  // F10（终审修复波）：取行 select 单源 core——服务端门面不再手抄八列
  it('投影面取消息行经 TRANSCRIPT_MESSAGE_SELECT 钉八列（core 单源）', async () => {
    const findMany = jest
      .fn()
      .mockResolvedValueOnce([{ id: 1 }]) // 全量 id 探测（select {id}）
      .mockResolvedValueOnce([
        {
          id: 1,
          role: 'user',
          blocks: '[{"type":"text","text":"m1"}]',
          modelId: null,
          assistantId: null,
          error: null,
          durationMs: null,
          createdAt: new Date('2026-12-01T00:00:00.000Z'),
        },
      ]);
    const service = new SessionTranscriptService(
      {
        sessionRecord: {
          // 非 async 直返决议（require-await 规避，与门面 isEnabled 同款）
          findUnique: () =>
            Promise.resolve({
              id: 999_301,
              title: 't',
              workspaceId: null,
              createdAt: new Date('2026-12-01T00:00:00.000Z'),
            }),
          findMany: () => Promise.resolve([]),
        },
        messageRecord: { findMany },
      } as never,
      { dataRoot: dirs.dataRoot, appVersion: 'test' },
    );
    await service.recordCompact(999_301, 'manual');
    expect(findMany).toHaveBeenLastCalledWith({
      where: { sessionId: 999_301, id: { in: [1] } },
      orderBy: { id: 'asc' },
      select: TRANSCRIPT_MESSAGE_SELECT,
    });
    expect(existsSync(fileOf(999_301))).toBe(true);
  }, 15000);

  it('删除工作空间：其会话的记录文件随删', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner, transcripts } = makeTranscriptRunner([say('留痕')]);
    await runner.run({ sessionId: session.id, content: 'hi' });
    expect(existsSync(fileOf(session.id))).toBe(true);
    const row = await db.prisma.sessionRecord.findUniqueOrThrow({
      where: { id: session.id },
      select: { workspaceId: true },
    });
    const service = new WorkspaceService(
      db.prisma,
      new EventBusService(),
      transcripts,
    );
    await service.delete({ id: row.workspaceId });
    // 冲刷屏障：remove 是 fire-and-forget，同会话尾链 touch 排其后
    await transcripts.touch(session.id);
    expect(existsSync(fileOf(session.id))).toBe(false);
  }, 15000);

  // RM 批（spec 2026-12-22 §4.1 / §4.3 / §4.5）：保留期——归一单份在 core，这里钉装配语义
  it('sweepExpired：缺省 30 天——31 天前的删、29 天前的留；关闭返回 0；不可解析返回 0 并记 warn', async () => {
    const { transcripts } = makeTranscriptRunner([]);
    putAgedFile(999_301, 31);
    putAgedFile(999_302, 29);
    expect(await transcripts.sweepExpired()).toBe(1);
    expect(existsSync(fileOf(999_301))).toBe(false);
    expect(existsSync(fileOf(999_302))).toBe(true);

    const off = new SessionTranscriptService(db.prisma, {
      dataRoot: dirs.dataRoot,
      appVersion: 'test',
      retention: { enabled: false, days: 7 },
    });
    putAgedFile(999_302, 400);
    expect(await off.sweepExpired()).toBe(0);
    expect(existsSync(fileOf(999_302))).toBe(true);

    const broken = new SessionTranscriptService(db.prisma, {
      dataRoot: dirs.dataRoot,
      appVersion: 'test',
      retention: { enabled: true, days: 0 },
    });
    const warnSpy = jest.spyOn(Logger.prototype, 'warn');
    try {
      expect(await broken.sweepExpired()).toBe(0);
      expect(warnSpy).toHaveBeenCalledWith(
        `会话记录保留期配置不可解析，按关闭处理（不清扫）：目录 ${path.join(dirs.dataRoot, 'transcripts')}`,
      );
    } finally {
      warnSpy.mockRestore();
    }
    expect(existsSync(fileOf(999_302))).toBe(true);
  }, 15000);

  it('sweepExpired：天数取配置值（7 天——8 天前的删、6 天前的留）', async () => {
    const transcripts = new SessionTranscriptService(db.prisma, {
      dataRoot: dirs.dataRoot,
      appVersion: 'test',
      retention: { enabled: true, days: 7 },
    });
    putAgedFile(999_311, 8);
    putAgedFile(999_312, 6);
    expect(await transcripts.sweepExpired()).toBe(1);
    expect(existsSync(fileOf(999_311))).toBe(false);
    expect(existsSync(fileOf(999_312))).toBe(true);
  }, 15000);

  it('onModuleInit：挂每日定时器（24 小时）——触发即按保留期清扫并记 info；onModuleDestroy 清理定时器', async () => {
    const setIntervalSpy = jest.spyOn(global, 'setInterval');
    const clearIntervalSpy = jest.spyOn(global, 'clearInterval');
    const logSpy = jest.spyOn(Logger.prototype, 'log');
    try {
      const transcripts = new SessionTranscriptService(db.prisma, {
        dataRoot: dirs.dataRoot,
        appVersion: 'test',
        retention: { enabled: true, days: 7 },
      });
      putAgedFile(999_321, 8);
      transcripts.onModuleInit();
      // 启动清扫先行落定（同样按 7 天删）
      await waitFor(() => {
        expect(existsSync(fileOf(999_321))).toBe(false);
      });
      const tickIndex = setIntervalSpy.mock.calls.findIndex(
        (call) => call[1] === 24 * 60 * 60 * 1000,
      );
      expect(tickIndex).toBeGreaterThanOrEqual(0);
      const timer = setIntervalSpy.mock.results[tickIndex]
        .value as NodeJS.Timeout;
      const tick = setIntervalSpy.mock.calls[tickIndex][0];
      logSpy.mockClear();
      putAgedFile(999_322, 8);
      tick();
      await waitFor(() => {
        expect(existsSync(fileOf(999_322))).toBe(false);
        expect(logSpy).toHaveBeenCalledWith(
          `会话记录保留期清扫：目录 ${path.join(dirs.dataRoot, 'transcripts')}，保留 7 天，删除过期文件 1 个`,
        );
      });
      transcripts.onModuleDestroy();
      expect(clearIntervalSpy).toHaveBeenCalledWith(timer);
    } finally {
      logSpy.mockRestore();
      clearIntervalSpy.mockRestore();
      setIntervalSpy.mockRestore();
    }
  }, 15000);
});
