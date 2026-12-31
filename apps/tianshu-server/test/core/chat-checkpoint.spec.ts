// resumeTurn 远程化批 Task 1（2026-11-30）：server chat checkpoint 面——
// checkpoint-store chat 函数族（desktop electron/domains/ai/orchestration/
// checkpoint-store.ts 同名族逐行同构 mirror）+ chat-runner 装配注入。
//
// 五锚（task-1-brief）：
// ① GLOB 扫锚：chat thread（chatThreadId 形）被 latestPendingChatTurn 命中
//   （真 SqliteSaver warm-up + checkpoint 时间序取最新轮；无行/他会话 null）
// ② 前缀隔离锚：graph run thread（threadIdOfRun 形）不被 chat 探测扫出
//   （GLOB 段边界精确：chat-92-turn-* 不误伤 chat-920-turn-*；批清不波及
//   graph 命名空间与他会话）
// ③ 装配注入锚：ChatRunnerService streamAndPersist 经 runChatStream 请求面
//   观测 checkpointer 在座（getCheckpointSaver 单例同实例）+ threadId 形态
//   = chatThreadId(sessionId, turnKey-uuid) + 每轮独立 thread
// ④ resume 分流锚：resume 传参 → 请求面携带 resumeThread: true + threadId
//   复用既有轮（null 重入既有 thread，不重分配）
// ⑤ 终态清理锚：终态轮 finally deleteChatThread（latestPendingChatTurn 归
//   null——存在即 pending 语义与 desktop 一致）；意外中断（assistant 落库
//   失败逃逸）thread 保留供恢复探测
//
// 形态：graph-checkpoint-store.spec 运行时桩（checkpoints.db 落临时根，
// better-sqlite3 经 jest moduleNameMapper 指桌面 .native-node node-ABI 副本）
// + chat-runner.spec 夹具（createTestDb + makeRunner + seedSession，scripted
// 模型）。runChatStream 请求面经 jest.mock 工厂替换捕获（spread 全量透传，
// desktop vi.mock importOriginal 同款语义；@tianshu/core dist exports 为
// non-configurable getter，jest.spyOn redefine 报错故走工厂形态）。
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import * as core from '@tianshu/core';
import type { Prisma } from '@prisma/client';
import type { ChatStreamChunk } from '@tianshu/protocol';
import type { TurnResult } from 'src/core/chat/chat-stream-orchestrator';
import {
  runChatStream,
  type ChatRunnerRunOptions,
} from 'src/core/chat-runner.service';
import {
  installGraphExecutorRuntime,
  resetGraphExecutorRuntime,
} from 'src/core/graph/executor-runtime';
import {
  chatThreadLastCheckpointAt,
  chatThreadId,
  closeCheckpointStore,
  deleteChatThread,
  deleteChatThreadsBySession,
  getCheckpointSaver,
  latestPendingChatTurn,
} from 'src/core/graph/checkpoint-store';
import { createTestDb, type TestDb } from '../support/test-db';
import {
  appendCompactableHistory,
  makeDirs,
  makeRunner,
  seedSession,
  type TestDirs,
} from '../support/chat-fixture';
import { scriptedChatModel } from '../helpers/scripted-chat-model';

// ---------- checkpoints.db 直连断言（第二连接用毕即关——Windows 打开句柄会阻 rmSync 清场） ----------

const checkpointsPath = join(
  mkdtempSync(join(tmpdir(), 'tianshu-chat-cp-')),
  'checkpoints.db',
);

/** 精确 thread_id 行数（库/表缺席计 0——desktop threadRowCount 同构） */
const threadRowCount = (threadId: string): number => {
  if (!existsSync(checkpointsPath)) {
    return 0;
  }
  const db = new Database(checkpointsPath);
  try {
    return Number(
      db
        .prepare('SELECT COUNT(*) AS c FROM checkpoints WHERE thread_id = ?')
        .get(threadId)!.c,
    );
  } catch {
    return 0;
  } finally {
    db.close();
  }
};

/** 直连造行（隔离锚种子；表须已建——warm-up 先行；desktop seedThreadRow 同构） */
const seedThreadRow = (threadId: string): void => {
  const db = new Database(checkpointsPath);
  try {
    db.prepare(
      "INSERT OR REPLACE INTO checkpoints (thread_id, checkpoint_ns, checkpoint_id) VALUES (?, '', ?)",
    ).run(threadId, `seed-${threadId}`);
  } finally {
    db.close();
  }
};

// ---------- 夹具（graph-checkpoint-store.spec 运行时桩同款最小面） ----------

const runtimeStub = { checkpointsDbPath: () => checkpointsPath } as never;

/** 真 SqliteSaver warm-up：core 直跑一轮建表 + 落 chat thread 行（desktop
 *  chat-checkpoint.test.ts warmUpThread 同构；经 chat-runner 薄包装消费） */
const warmUpThread = async (threadId: string): Promise<void> => {
  const { model } = scriptedChatModel([
    { steps: [{ kind: 'text', delta: 'warm' }] },
  ]);
  await runChatStream({
    model,
    history: [
      {
        role: 'user',
        blocks: JSON.stringify([{ type: 'text', text: 'warm' }]),
      },
    ],
    params: {},
    checkpointer: getCheckpointSaver(),
    threadId,
  });
};

// ---------- runChatStream 请求面捕获（③④⑤ 装配观测） ----------

type StreamAndPersistFace = {
  /** 私有回合包装的实际返回：首轮的回合结局（编排器替身不交回结局时 undefined） */
  streamAndPersist: (
    sessionId: number,
    userId: number,
    abort: AbortController,
    options: ChatRunnerRunOptions,
    resume?: { threadId: string; turnKey: string },
  ) => Promise<TurnResult | undefined>;
};

// —— @tianshu/core runChatStream spy（desktop vi.mock importOriginal 透传
// 同款语义的 jest 形态；行为零改动——捕获包装后原样透传）：@tianshu/core
// dist CJS exports 为 defineProperty getter（non-configurable），
// jest.spyOn redefine 报「Cannot redefine property」——故整模块工厂替换
// （spread 全量透传 + runChatStream 捕获包装），chat-runner 内部调用经
// 模块注册表命中本替身
jest.mock('@tianshu/core', () => {
  const actual =
    jest.requireActual<typeof import('@tianshu/core')>('@tianshu/core');
  const calls: Array<Record<string, unknown>> = [];
  return {
    ...actual,
    __runChatStreamCalls: calls,
    runChatStream: (options: Record<string, unknown>) => {
      calls.push(options);
      return actual.runChatStream(options as never);
    },
  };
});

/** 请求面调用记录（捕获数组由 mock 工厂持有；用例首行清零防串场） */
const coreRunChatStreamCalls = (): Array<Record<string, unknown>> => {
  const calls = (
    core as unknown as {
      __runChatStreamCalls: Array<Record<string, unknown>>;
    }
  ).__runChatStreamCalls;
  calls.length = 0;
  return calls;
};

beforeAll(() => {
  installGraphExecutorRuntime(runtimeStub);
});

afterAll(() => {
  resetGraphExecutorRuntime();
  closeCheckpointStore();
  rmSync(join(checkpointsPath, '..'), { recursive: true, force: true });
});

// ===========================================================================
// A. checkpoint-store chat 函数族（① GLOB 扫锚 / ② 前缀隔离锚 / 清理面）
// ===========================================================================

describe('A. checkpoint-store chat 函数族（desktop mirror）', () => {
  it('① GLOB 扫锚：chatThreadId 形 thread 被 latestPendingChatTurn 命中（checkpoint 时间序取最新轮）', async () => {
    expect(chatThreadId(90, 'abc')).toBe('chat-90-turn-abc');
    // 无行/库未触：null
    expect(latestPendingChatTurn(90)).toBeNull();

    await warmUpThread(chatThreadId(90, 'first'));
    // uuid6 时间戳分辨率 100ns，留缝防同值（desktop C1 同款）
    await new Promise((resolve) => setTimeout(resolve, 5));
    await warmUpThread(chatThreadId(90, 'second'));

    const turn = latestPendingChatTurn(90);
    expect(turn?.turnKey).toBe('second');
    expect(turn?.threadId).toBe('chat-90-turn-second');
    expect(turn?.interruptedAt).not.toBeNull();
    expect(Number.isNaN(Date.parse(turn!.interruptedAt!))).toBe(false);
    // 他会话不受波及
    expect(latestPendingChatTurn(91)).toBeNull();
  }, 15000);

  it('② 前缀隔离锚：graph run thread 不被 chat 探测扫出；GLOB 段边界精确；批清不波及 graph/他会话', async () => {
    seedThreadRow('graph-7-run-3');
    seedThreadRow(chatThreadId(92, 'x'));
    seedThreadRow(chatThreadId(920, 'x'));

    // chat 探测命中各自会话的 chat 行（interruptedAt null——seed id 非 uuid，
    // 尽力估计语义）；graph 行不被任何 chat 探测扫出
    expect(latestPendingChatTurn(92)).toEqual({
      threadId: 'chat-92-turn-x',
      turnKey: 'x',
      interruptedAt: null,
    });
    expect(latestPendingChatTurn(920)).toEqual({
      threadId: 'chat-920-turn-x',
      turnKey: 'x',
      interruptedAt: null,
    });
    expect(latestPendingChatTurn(93)).toBeNull();

    // 会话批清：段边界精确（chat-92-turn-* 不误伤 chat-920-turn-*），
    // graph 命名空间不受波及
    await deleteChatThreadsBySession(92);
    expect(threadRowCount('chat-92-turn-x')).toBe(0);
    expect(threadRowCount('chat-920-turn-x')).toBeGreaterThan(0);
    expect(threadRowCount('graph-7-run-3')).toBeGreaterThan(0);
  });

  it('deleteChatThread 单清 + chatThreadLastCheckpointAt 时间探测（缺席 null）', async () => {
    const threadId = chatThreadId(94, 'ts');
    await warmUpThread(threadId);
    const at = await chatThreadLastCheckpointAt(threadId);
    expect(at).not.toBeNull();
    expect(Number.isNaN(Date.parse(at!))).toBe(false);

    await deleteChatThread(threadId);
    expect(threadRowCount(threadId)).toBe(0);
    expect(await chatThreadLastCheckpointAt(threadId)).toBeNull();
    expect(
      await chatThreadLastCheckpointAt(chatThreadId(94, 'absent')),
    ).toBeNull();
  }, 15000);
});

// ===========================================================================
// B. chat-runner 装配注入（③ 装配注入锚 / ④ resume 分流锚 / ⑤ 终态清理锚）
// ===========================================================================

describe('B. chat-runner 装配注入（resumeTurn 远程化批 Task 1）', () => {
  let db: TestDb;
  let dirs: TestDirs;

  beforeAll(async () => {
    db = await createTestDb();
    dirs = makeDirs('tianshu-chat-cp-runner-');
  }, 120_000);

  afterAll(async () => {
    await db.cleanup();
    dirs.cleanup();
  });

  it('③ 装配注入锚：runChatStream 请求面 checkpointer 在座（getCheckpointSaver 同实例）+ threadId 形态 chatThreadId(sessionId, uuid)；每轮独立 thread；⑤ 终态半：正常完 thread 删净', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner } = makeRunner(db, dirs, [
      {
        steps: [{ kind: 'text', delta: '第一答' }],
        usage: { input: 4, output: 6 },
      },
      {
        steps: [{ kind: 'text', delta: '第二答' }],
        usage: { input: 2, output: 4 },
      },
    ]);
    const calls = coreRunChatStreamCalls();
    const chunks: ChatStreamChunk[] = [];
    await runner.run({
      sessionId: session.id,
      content: '第一问',
      onChunk: (chunk) => chunks.push(chunk),
    });

    const opts1 = calls.at(-1)!;
    expect(opts1.checkpointer).toBe(getCheckpointSaver());
    expect(String(opts1.threadId)).toMatch(
      new RegExp(`^chat-${session.id}-turn-[0-9a-f-]{8,}$`),
    );
    expect(opts1.resumeThread).toBeUndefined();
    // chunk 序列零变化（text-delta…finish 收尾——终态 chunk 后推次序保持）
    expect(chunks).toEqual([
      { type: 'text-delta', text: '第一答' },
      { type: 'finish' },
    ]);
    // ⑤ 终态半：正常完 → thread 删净（存在即 pending 语义）
    expect(latestPendingChatTurn(session.id)).toBeNull();

    // 每轮独立 thread：第二轮 threadId 唯一且不串前轮 checkpoint
    await runner.run({
      sessionId: session.id,
      content: '第二问',
      onChunk: () => {},
    });
    const opts2 = calls.at(-1)!;
    expect(opts2.threadId).not.toBe(opts1.threadId);
    expect(latestPendingChatTurn(session.id)).toBeNull();
  }, 20000);

  it('④ resume 分流锚：resume 传参 → 请求面 resumeThread: true + threadId 复用既有轮；⑤ 终态半：resume 收尾照常清理', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner } = makeRunner(db, dirs, [
      { steps: [{ kind: 'text', delta: '续答' }] },
    ]);
    // 造 pending thread（真跑一轮——真实多 checkpoint 行形态）
    const threadId = chatThreadId(session.id, 'resumable');
    await warmUpThread(threadId);
    expect(latestPendingChatTurn(session.id)).not.toBeNull();

    const calls = coreRunChatStreamCalls();
    const chunks: ChatStreamChunk[] = [];
    const abort = new AbortController();
    await (runner as unknown as StreamAndPersistFace).streamAndPersist(
      session.id,
      1,
      abort,
      { sessionId: session.id, content: '', onChunk: (c) => chunks.push(c) },
      { threadId, turnKey: 'resumable' },
    );
    const opts = calls.at(-1)!;
    expect(opts.resumeThread).toBe(true);
    expect(opts.threadId).toBe(threadId);
    expect(opts.checkpointer).toBe(getCheckpointSaver());
    // ⑤ 终态半：resume 轮收尾照常终态清理（desktop resumeTurn 收尾语义）
    expect(latestPendingChatTurn(session.id)).toBeNull();
  }, 20000);

  it('⑤ 终态清理锚（保留半）：意外中断（assistant 落库失败逃逸）thread 保留供恢复探测', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner } = makeRunner(db, dirs, [
      { steps: [{ kind: 'text', delta: '完整回答' }] },
    ]);
    // 意外中断形态：streamAndPersist try 内 assistant 落库失败逃逸（desktop
    // B4 锚同构——实例 patch 私有 appendMessage；同步抛即断链）
    (runner as unknown as { appendMessage: unknown }).appendMessage = () => {
      throw new Error('PERSIST_FAILED');
    };
    const calls = coreRunChatStreamCalls();
    const abort = new AbortController();
    await expect(
      (runner as unknown as StreamAndPersistFace).streamAndPersist(
        session.id,
        1,
        abort,
        { sessionId: session.id, content: '' },
      ),
    ).rejects.toThrow('PERSIST_FAILED');

    // 意外中断：本轮 thread 保留（真实流落过状态——存在即 pending 直证）
    const opts = calls.at(-1)!;
    const threadId = String(opts.threadId);
    expect(threadId).toMatch(new RegExp(`^chat-${session.id}-turn-`));
    const turn = latestPendingChatTurn(session.id);
    expect(turn?.threadId).toBe(threadId);
    expect(await chatThreadLastCheckpointAt(threadId)).not.toBeNull();
  }, 20000);

  it('压缩回滚后本会话不再有可恢复的 thread：摘要轮 assistant 落库失败逃逸（编排器保留 thread）→ 回滚删行并清掉', async () => {
    const { session } = await seedSession(db, dirs);
    // 有可摘要的内容才会跑摘要轮（前置段对空会话直接跳过）
    await appendCompactableHistory(db, session.id);
    const { runner } = makeRunner(db, dirs, [
      { steps: [{ kind: 'text', delta: '摘要' }] },
    ]);
    // 指令 user 行照常落库、摘要 assistant 行落库时抛错（实例 patch 私有
    // appendMessage——同上一条用例的手法，只拦 assistant 行）
    const face = runner as unknown as {
      appendMessage: (message: { role: string }) => Promise<number | undefined>;
    };
    const appendOriginal = face.appendMessage.bind(runner) as (message: {
      role: string;
    }) => Promise<number | undefined>;
    face.appendMessage = (message) =>
      message.role === 'assistant'
        ? Promise.reject(new Error('PERSIST_FAILED'))
        : appendOriginal(message);
    const chunks: ChatStreamChunk[] = [];
    // 时点快照：静默终态 error 推出的那一刻读两样同步状态——thread 探测 + 回滚
    // 删行完成（deleteMany 兑现）后置位的标志（不能靠在 chunk 回调里现发查询：
    // 查询是异步的，读到什么取决于调度，不作时点证据）
    type DeleteMany = (
      args: Prisma.MessageRecordDeleteManyArgs | undefined,
    ) => Prisma.PrismaPromise<Prisma.BatchPayload>;
    const messages = db.prisma.messageRecord as unknown as {
      deleteMany: DeleteMany;
    };
    const deleteOriginal = messages.deleteMany.bind(messages) as DeleteMany;
    let rowsDeleted = false;
    const deleteSpy = jest
      .spyOn(db.prisma.messageRecord, 'deleteMany')
      .mockImplementation(((
        args: Prisma.MessageRecordDeleteManyArgs | undefined,
      ) =>
        deleteOriginal(args).then((result) => {
          rowsDeleted = true;
          return result;
        })) as DeleteMany);
    const stateOnQuietError: Array<{
      pending: ReturnType<typeof latestPendingChatTurn>;
      rowsDeleted: boolean;
    }> = [];
    // 判定失败不是异常：compact 正常收尾
    try {
      await expect(
        runner.compact({
          sessionId: session.id,
          onChunk: (chunk) => {
            chunks.push(chunk);
            if (chunk.type === 'error') {
              stateOnQuietError.push({
                pending: latestPendingChatTurn(session.id),
                rowsDeleted,
              });
            }
          },
        }),
      ).resolves.toBeUndefined();
    } finally {
      deleteSpy.mockRestore();
    }
    // 摘要轮的 thread 随回滚清掉——控制端不再出「从中断处继续」
    expect(latestPendingChatTurn(session.id)).toBeNull();
    // 指令行已回滚（只剩基线四行、没有指令行）、失败经 notice 说明原因
    const remaining = await db.prisma.messageRecord.findMany({
      where: { sessionId: session.id },
      select: { blocks: true },
    });
    expect(remaining).toHaveLength(4);
    expect(remaining.some((m) => m.blocks.includes('压缩为一份简洁'))).toBe(
      false,
    );
    expect(chunks.filter((chunk) => chunk.type === 'notice')).toHaveLength(1);
    // 时点：静默 error 推出的那一刻回滚已经做完——行已删、thread 已清（控制端
    // 收到终态 error 即重拉会话状态，读到的恒是回滚后的状态）；且先于 notice
    expect(stateOnQuietError).toEqual([{ pending: null, rowsDeleted: true }]);
    expect(chunks.map((chunk) => chunk.type)).toContain('error');
    expect(chunks.findIndex((chunk) => chunk.type === 'error')).toBeLessThan(
      chunks.findIndex((chunk) => chunk.type === 'notice'),
    );
  }, 20000);
});
