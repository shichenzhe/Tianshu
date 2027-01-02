// resumeTurn 远程化批 Task 2（2026-11-30）：server 探测面 + resumeTurn 公开
// 恢复面（desktop electron/domains/ai/chat/chat.service.ts :3124
// findResumableTurn / :1376 resumeTurn 形态 mirror）。
//
// 四锚（task-2-brief）+ T1 review 两项强制输入：
// ① 探测面锚（半1/半2/半3）：中断轮 → {turnKey, interruptedAt}；aborts 门
//   （在飞轮不透）；幽灵缝过滤（thread 时间早于会话行 = id 复用孤儿，探测
//   面就地清扫后 null——desktop B6 mirror）
// ②（端点面锚，见 test/modules/session-resume.spec.ts）
// ⑤ 接管扫对位锚（T1 强制输入①，desktop chat-resume.test.ts:897 B5 对位
//   形态照抄）：新轮 send 时 deleteChatThreadsBySession 接管扫——T1 变异
//   M3 证明该面 6 锚全盲，本锚直证 DB 行级清场
// ⑥ error 帧锚（T1 强制输入②）：错误路径终态 chunk 时序——先删 thread
//   后推 error（error chunk 送达时点同步探测 thread 行数必须已清零）
// 另含 resumeTurn runner 面守卫矩阵（RESUME_THREAD_LOST/归属/归档/并发）
// 与续跑收敛（desktop B1/B7 同构）。
//
// 形态：chat-checkpoint.spec 同款——运行时桩（checkpoints.db 落临时根，
// better-sqlite3 经 jest moduleNameMapper 指桌面 .native-node node-ABI 副本）
// + chat-runner.spec 夹具（createTestDb + makeRunner + seedSession，scripted
// 模型）+ runChatStream 请求面捕获（spread 全量透传工厂替换）。
// ⚠ checkpoint store 为模块级单例（同文件各用例共享 checkpoints.db），
// 主库须单份共享（session id 自增不复位）——防 chat-{id}-turn- 命名空间
// 跨组串号（首轮实现 per-describe 库即此翻车）。
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import * as core from '@tianshu/core';
import type { ChatStreamChunk } from '@tianshu/protocol';
import { runChatStream } from 'src/core/chat-runner.service';
import {
  installGraphExecutorRuntime,
  resetGraphExecutorRuntime,
} from 'src/core/graph/executor-runtime';
import {
  chatThreadId,
  closeCheckpointStore,
  getCheckpointSaver,
  latestPendingChatTurn,
} from 'src/core/graph/checkpoint-store';
import { createTestDb, type TestDb } from '../support/test-db';
import {
  makeDirs,
  makeRunner,
  seedSession,
  type TestDirs,
} from '../support/chat-fixture';
import { scriptedChatModel } from '../helpers/scripted-chat-model';
import { AbortableChatModel } from '../helpers/abortable-chat-model';

// ---------- checkpoints.db 直连断言（第二连接用毕即关——Windows 打开句柄会阻 rmSync 清场） ----------

const checkpointsPath = join(
  mkdtempSync(join(tmpdir(), 'tianshu-chat-resume-')),
  'checkpoints.db',
);

/** 精确 thread_id 行数（库/表缺席计 0——chat-checkpoint.spec 同款） */
const threadRowCount = (threadId: string): number => {
  if (!existsSync(checkpointsPath)) {
    return 0;
  }
  const db = new Database(checkpointsPath);
  try {
    return Number(
      (
        db
          .prepare('SELECT COUNT(*) AS c FROM checkpoints WHERE thread_id = ?')
          .get(threadId) as { c: number }
      ).c,
    );
  } catch {
    return 0;
  } finally {
    db.close();
  }
};

/** 前缀行数（接管扫锚：GLOB 段边界精确——chat-105-turn-* 不误伤
 *  chat-1050-turn-*；desktop chat-resume.test.ts threadPrefixCount 同构） */
const threadPrefixCount = (prefix: string): number => {
  if (!existsSync(checkpointsPath)) {
    return 0;
  }
  const db = new Database(checkpointsPath);
  try {
    return Number(
      (
        db
          .prepare(
            'SELECT COUNT(*) AS c FROM checkpoints WHERE thread_id GLOB ?',
          )
          .get(`${prefix}*`) as { c: number }
      ).c,
    );
  } catch {
    return 0;
  } finally {
    db.close();
  }
};

// ---------- 夹具（chat-checkpoint.spec 运行时桩同款最小面） ----------

const runtimeStub = { checkpointsDbPath: () => checkpointsPath } as never;

/** 真 SqliteSaver warm-up：core 直跑一轮建表 + 落 chat thread 行
 *  （chat-checkpoint.spec warmUpThread 同构；经 chat-runner 薄包装消费；
 *  仅探测/接管/守卫面消费——行在座即 pending） */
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

/**
 * 真中断轮 warm-up（resume 输出面用）：core 直跑 + abort 中断——首块文本
 * 后模型节点悬挂中被打断（AbortableChatModel，checkpoint 停在节点边界），
 * null 重入时模型节点重执行产出新文本。completed thread 的 null 重入零
 * 产出直达 finish（终态回放），非恢复语义形态。错误路径不可用：模型错误
 * 会被 core 重试预算消费并 resetThreadForReattempt 清 thread（恢复面需要
 * thread 在座）——abort 分类无重试不清底，为真中断形态
 */
const warmUpInterrupted = async (
  threadId: string,
): Promise<AbortableChatModel> => {
  const model = new AbortableChatModel('断');
  const aborter = new AbortController();
  const result = await runChatStream({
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
    abortSignal: aborter.signal,
    onChunk: (chunk: ChatStreamChunk) => {
      if (chunk.type === 'text-delta') {
        // 首块送达后微延迟再 abort——确保 abort 在节点悬挂中命中（即时
        // abort 竞速在首块 yield 前，节点未入即取消，不落节点边界态）
        setTimeout(() => aborter.abort(), 15);
      }
    },
  });
  // 用户主动中止不是错误（core onError abort 豁免，desktop 同语义）——
  // errorCode 缺席；已生成部分照常保留（恢复面：thread 行在座）
  expect(result.errorCode).toBeUndefined();
  expect(result.blocks.map((b) => b.type)).toContain('text');
  return model;
};

// —— @tianshu/core runChatStream spy（chat-checkpoint.spec 同款工厂替换：
// dist exports 为 non-configurable getter，jest.spyOn redefine 报错）——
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

describe('ChatRunnerService 探测面 + resumeTurn（resumeTurn 远程化批 Task 2）', () => {
  // 单份主库 + 单份 checkpoints.db（模块级单例共享——见文件头 ⚠）
  let db: TestDb;
  let dirs: TestDirs;

  beforeAll(async () => {
    installGraphExecutorRuntime(runtimeStub);
    db = await createTestDb();
    dirs = makeDirs('tianshu-chat-resume-');
  }, 120_000);

  afterAll(async () => {
    resetGraphExecutorRuntime();
    closeCheckpointStore();
    await db.cleanup();
    dirs.cleanup();
    rmSync(join(checkpointsPath, '..'), { recursive: true, force: true });
  });

  // =========================================================================
  // A. 探测面 findResumableTurn（① 探测面锚——desktop :3124 形态 mirror）
  // =========================================================================

  describe('A. 探测面 findResumableTurn（desktop :3124 mirror）', () => {
    it('① 半1：中断轮 → {turnKey, interruptedAt}（status 面数据源；最新 checkpoint 时间 ISO）', async () => {
      const { session } = await seedSession(db, dirs);
      // 会话行早于 checkpoint（seed 即时序），合法 pending
      await warmUpThread(chatThreadId(session.id, 'interrupted'));

      const { runner } = makeRunner(db, dirs, [
        { steps: [{ kind: 'text', delta: '占位' }] },
      ]);
      const got = await runner.findResumableTurn({
        id: session.id,
        createdAt: session.createdAt,
      });
      expect(got).toEqual({
        turnKey: 'interrupted',
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- jest 非对称匹配器的类型是 any
        interruptedAt: expect.any(String),
      });
      expect(Number.isNaN(Date.parse(got!.interruptedAt!))).toBe(false);
      // 无 pending 的会话：null
      const { session: other } = await seedSession(db, dirs);
      expect(
        await runner.findResumableTurn({
          id: other.id,
          createdAt: other.createdAt,
        }),
      ).toBeNull();
    }, 20000);

    it('① 半2：aborts 门——在飞轮不透恢复标记（desktop :3128 mirror）', async () => {
      const { session } = await seedSession(db, dirs);
      await warmUpThread(chatThreadId(session.id, 'live'));
      const { runner } = makeRunner(db, dirs, [
        { steps: [{ kind: 'text', delta: '占位' }] },
      ]);
      const internals = runner as unknown as {
        aborts: Map<number, AbortController>;
      };
      // 在飞（流式中不渲染「从中断处继续」）
      internals.aborts.set(session.id, new AbortController());
      expect(
        await runner.findResumableTurn({
          id: session.id,
          createdAt: session.createdAt,
        }),
      ).toBeNull();
      // 在飞结束：恢复标记透出
      internals.aborts.delete(session.id);
      expect(
        (
          await runner.findResumableTurn({
            id: session.id,
            createdAt: session.createdAt,
          })
        )?.turnKey,
      ).toBe('live');
    }, 20000);

    it('① 半3：幽灵缝过滤——thread 时间早于会话行：就地清扫后 null（desktop B6 mirror）', async () => {
      const { session } = await seedSession(db, dirs);
      const threadId = chatThreadId(session.id, 'ghost');
      await warmUpThread(threadId);
      // id 复用孤儿形态：会话行晚于 checkpoint 时间（update createdAt 至未来）
      await db.prisma.sessionRecord.update({
        where: { id: session.id },
        data: { createdAt: new Date(Date.now() + 60_000) },
      });

      const { runner } = makeRunner(db, dirs, [
        { steps: [{ kind: 'text', delta: '占位' }] },
      ]);
      expect(
        await runner.findResumableTurn({
          id: session.id,
          createdAt: new Date(Date.now() + 60_000),
        }),
      ).toBeNull();
      // 孤儿 thread 被探测面就地清扫
      expect(threadRowCount(threadId)).toBe(0);
      expect(latestPendingChatTurn(session.id)).toBeNull();
    }, 20000);
  });

  // =========================================================================
  // B. resumeTurn 公开恢复面（desktop :1376 形态 mirror：守卫矩阵 + 续跑收敛）
  // =========================================================================

  describe('B. resumeTurn 公开恢复面（desktop :1376 mirror）', () => {
    it('B1 续跑收敛：checkpoint 重放 chunks text-delta→finish + assistant 落行 + 终态清理（desktop B1 同构）', async () => {
      const { session } = await seedSession(db, dirs);
      const threadId = chatThreadId(session.id, 'resumable');
      // 真中断轮（abort 中断形态——null 重入重执行模型节点，见 helper 注释）
      const interruptedModel = await warmUpInterrupted(threadId);
      expect(interruptedModel.calls).toBe(1);
      expect(latestPendingChatTurn(session.id)).not.toBeNull();

      const { runner } = makeRunner(db, dirs, [
        { steps: [{ kind: 'text', delta: '续答' }] },
      ]);
      const calls = coreRunChatStreamCalls();
      const chunks: ChatStreamChunk[] = [];
      await runner.resumeTurn(session.id, 'resumable', 1, (c) =>
        chunks.push(c),
      );

      // null 重入既有 thread（desktop 裁定 2/3：不重分配不批清）
      const opts = calls.at(-1)!;
      expect(opts.resumeThread).toBe(true);
      expect(opts.threadId).toBe(threadId);
      // checkpoint 重放语义：中断轮模型节点重执行恰一次（interrupted 模型
      // 不再被触达——resume 用注入的新模型实例），续跑产出照常流式推送
      expect(interruptedModel.calls).toBe(1);
      expect(chunks).toEqual([
        { type: 'text-delta', text: '续答' },
        { type: 'finish' },
      ]);
      // 落单条 assistant 消息行（M-3：resume 段落单行）
      const assistantRows = await db.prisma.messageRecord.findMany({
        where: { sessionId: session.id, role: 'assistant' },
      });
      expect(assistantRows).toHaveLength(1);
      expect(assistantRows[0].blocks).toContain('续答');
      // 终态清理（desktop 裁定 3：收尾终态删 thread）
      expect(threadRowCount(threadId)).toBe(0);
      expect(latestPendingChatTurn(session.id)).toBeNull();
    }, 20000);

    it('B2 守卫矩阵：thread 缺席 RESUME_THREAD_LOST（desktop B7 同构）+ 归属 SESSION_NOT_FOUND + 归档 ARCHIVED_SESSION', async () => {
      const { session } = await seedSession(db, dirs);
      const { runner } = makeRunner(db, dirs, [
        { steps: [{ kind: 'text', delta: '占位' }] },
      ]);
      // thread 缺席：RESUME_THREAD_LOST
      await expect(runner.resumeTurn(session.id, 'missing', 1)).rejects.toThrow(
        'RESUME_THREAD_LOST',
      );
      // 归属（userId 对齐）：非本会话
      await expect(runner.resumeTurn(session.id, 'x', 2)).rejects.toThrow(
        'SESSION_NOT_FOUND',
      );
      // 归档会话只读（send 同口径）
      const { session: archived } = await seedSession(db, dirs, {
        archivedAt: new Date(),
      });
      await expect(runner.resumeTurn(archived.id, 'x', 1)).rejects.toThrow(
        'ARCHIVED_SESSION',
      );
      // 守卫矩阵轮未触达流面（模型零调用）
      expect(coreRunChatStreamCalls()).toHaveLength(0);
    }, 20000);

    it('B3 并发守卫：在飞轮 resume CONCURRENT_REQUEST（desktop 同款首条语句）', async () => {
      const { session } = await seedSession(db, dirs);
      await warmUpThread(chatThreadId(session.id, 'live'));
      const { runner } = makeRunner(db, dirs, [
        { steps: [{ kind: 'text', delta: '占位' }] },
      ]);
      const internals = runner as unknown as {
        aborts: Map<number, AbortController>;
      };
      internals.aborts.set(session.id, new AbortController());
      await expect(runner.resumeTurn(session.id, 'live', 1)).rejects.toThrow(
        'CONCURRENT_REQUEST',
      );
      internals.aborts.delete(session.id);
    }, 20000);
  });

  // =========================================================================
  // C. ⑤ 接管扫对位锚（T1 review 强制输入①——desktop chat-resume.test.ts:897
  //    B5 对位形态照抄：pending 时新消息接管，thread 清、恢复标记消失）
  // =========================================================================

  describe('C. ⑤ 接管扫对位锚（T1 强制输入①，desktop B5 对位）', () => {
    it('中断轮 pending 在座 → 新轮 run 接管：残留 thread 清净、恢复标记消失、新轮照常收敛', async () => {
      const { session } = await seedSession(db, dirs);
      // 造 pending（意外中断轮残留形态——warm-up 即真实 checkpoint 行）
      await warmUpThread(chatThreadId(session.id, 'stale'));
      expect(threadPrefixCount(`chat-${session.id}-turn-`)).toBeGreaterThan(0);

      const { runner } = makeRunner(db, dirs, [
        { steps: [{ kind: 'text', delta: '新答' }] },
      ]);
      const chunks: ChatStreamChunk[] = [];
      await runner.run({
        sessionId: session.id,
        content: '第二问',
        onChunk: (c) => chunks.push(c),
      });

      // 新轮接管扫 deleteChatThreadsBySession：残留 pending thread 清净
      // （含新轮自身终态 thread——存在即 pending 语义下探测面恒 null）
      expect(threadPrefixCount(`chat-${session.id}-turn-`)).toBe(0);
      expect(
        await runner.findResumableTurn({
          id: session.id,
          createdAt: session.createdAt,
        }),
      ).toBeNull();
      // 新轮照常收敛（desktop B5 尾断言）
      expect(chunks).toEqual([
        { type: 'text-delta', text: '新答' },
        { type: 'finish' },
      ]);
      const assistantRows = await db.prisma.messageRecord.findMany({
        where: { sessionId: session.id, role: 'assistant' },
      });
      expect(assistantRows).toHaveLength(1);
      expect(assistantRows[0].blocks).toContain('新答');
    }, 20000);
  });

  // =========================================================================
  // D. ⑥ error 帧锚（T1 review 强制输入②——错误路径终态 chunk 时序：先删
  //    thread 后推 error；error 送达时点同步探测 thread 行数必须已清零）
  // =========================================================================

  describe('D. ⑥ error 帧锚（T1 强制输入②：终态时序先删后推）', () => {
    it('模型错误轮：error chunk 送达时点 thread 行已清零（控制端 status 重拉无残留窗口）', async () => {
      const { session } = await seedSession(db, dirs);
      const { runner, model } = makeRunner(db, dirs, [
        {
          steps: [{ kind: 'text', delta: '断' }],
          error: new Error('MODEL_DIES'),
        },
      ]);
      coreRunChatStreamCalls();
      let threadRowsAtError = -1;
      const chunks: ChatStreamChunk[] = [];
      await runner.run({
        sessionId: session.id,
        content: '问',
        onChunk: (c) => {
          chunks.push(c);
          if (c.type === 'error') {
            // error 送达时点同步探测（单线程事件序——finally 先 await 删
            // thread 再 onChunk 推 error，送达时清理必已完成）
            threadRowsAtError = threadPrefixCount(`chat-${session.id}-turn-`);
          }
        },
      });

      const errorChunk = chunks.find(
        (c): c is Extract<ChatStreamChunk, { type: 'error' }> =>
          c.type === 'error',
      );
      expect(errorChunk).toBeDefined();
      expect(model.calls).toBeGreaterThan(0);
      // 时序直证：error 送达时 thread 已删（先删后推——红能力锚：若实现
      // 退化为先推后删，此处 ≥1 红）
      expect(threadRowsAtError).toBe(0);
      // 终态后无残留 pending
      expect(latestPendingChatTurn(session.id)).toBeNull();
    }, 20000);
  });
});
