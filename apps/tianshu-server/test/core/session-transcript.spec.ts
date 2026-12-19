// 会话记录（transcript）无头端接线（TR 批，spec 2026-12-19 §4.7 裁定 A9）：
// 真临时库 + scripted 假模型驱动 ChatRunnerService 全链——锚定接线点与落盘
// 行序：run 回合（meta → user → turn_start → assistant → turn_end）、
// regenerate / editAndResend 的显式 truncate（编辑重发 rev 2 重录）、compact
// 两处 compact_boundary、SessionRepository.delete 删文件、启动清扫孤儿。
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseTranscriptText } from '@tianshu/core/dist/session-transcript';
import { ChatRunnerService } from 'src/core/chat-runner.service';
import { SessionTranscriptService } from 'src/core/session-transcript.service';
import { SessionRepository } from 'src/modules/session/session.repository';
import {
  ScriptedChatModel,
  type StepScript,
} from '../helpers/scripted-chat-model';
import { createTestDb, type TestDb } from '../support/test-db';
import { makeDirs, seedSession, type TestDirs } from '../support/chat-fixture';

const say = (delta: string): StepScript => ({
  steps: [{ kind: 'text', delta }],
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

  function makeTranscriptRunner(scripts: StepScript[]): {
    runner: ChatRunnerService;
    transcripts: SessionTranscriptService;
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
    return { runner, transcripts };
  }

  it('run 一轮：文件在位，行序 meta → user → turn_start → assistant → turn_end', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner } = makeTranscriptRunner([say('你好')]);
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
    };
    expect(end.status).toBe('completed');
    expect(end.durationMs).toBeGreaterThanOrEqual(0);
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
  }, 15000);

  it('compact：清态与回填两处 compact_boundary（clear / manual）', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner, transcripts } = makeTranscriptRunner([
      say('摘要正文'),
      say('摘要正文二'),
    ]);
    // 首轮 compact：新会话无既有压缩态，清态差分为空（'clear' 按差分语义
    // 不落行），回填落 manual；次轮 compact 清既有压缩态 → 'clear' 与回填
    // 'manual' 两处齐落。touch 为同会话尾链冲刷屏障（recordCompact 是
    // fire-and-forget，读文件前须等其落盘）
    await runner.compact({ sessionId: session.id });
    await transcripts.touch(session.id);
    await runner.compact({ sessionId: session.id });
    await transcripts.touch(session.id);
    const boundaries = recordsOf(session.id)
      .filter((record) => record.type === 'compact_boundary')
      .map(
        (record) =>
          (record as { trigger: string; summary: string | null }).trigger,
      );
    expect(boundaries).toEqual(['manual', 'clear', 'manual']);
    expect(typesOf(session.id).at(-1)).toBe('compact_boundary');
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
    expect(existsSync(fileOf(session.id))).toBe(false);
  }, 15000);
});
